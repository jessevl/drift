// @file presign.go
// @description Pre-signed GET URLs for blobs on S3 storage (AWS Signature V4, query-string form), used when DRIFT_S3_REDIRECT=1.
// Used by: Store.Serve.
//
// PocketBase's filesystem hides its S3 client, so the URL is signed here with the standard library: no dependency and
// no bytes of the download pass through the server. The signature covers the host only, which is what every S3
// compatible service accepts for a plain GET.
package blobs

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

// S3Target is where the blobs live: the bucket settings of the PocketBase app.
type S3Target struct {
	Bucket         string
	Region         string
	Endpoint       string // a host, with or without a scheme
	AccessKey      string
	Secret         string
	ForcePathStyle bool
}

// PresignGET returns a URL that serves the object for ttl without credentials. The response disposition is signed
// into the URL, so the browser saves the file under the right name.
func PresignGET(t S3Target, key, disposition string, now time.Time, ttl time.Duration) string {
	scheme, host := "https", t.Endpoint
	if i := strings.Index(host, "://"); i >= 0 {
		scheme, host = host[:i], host[i+3:]
	}
	host = strings.TrimSuffix(host, "/")
	path := "/" + key
	if t.ForcePathStyle {
		path = "/" + t.Bucket + path
	} else {
		host = t.Bucket + "." + host
	}
	canonicalPath := encodePath(path)

	stamp := now.UTC().Format("20060102T150405Z")
	date := stamp[:8]
	scope := date + "/" + t.Region + "/s3/aws4_request"
	query := map[string]string{
		"X-Amz-Algorithm":     "AWS4-HMAC-SHA256",
		"X-Amz-Credential":    t.AccessKey + "/" + scope,
		"X-Amz-Date":          stamp,
		"X-Amz-Expires":       strconv.Itoa(int(ttl.Seconds())),
		"X-Amz-SignedHeaders": "host",
	}
	if disposition != "" {
		query["response-content-disposition"] = disposition
	}
	canonicalQuery := encodeQuery(query)

	canonical := strings.Join([]string{"GET", canonicalPath, canonicalQuery, "host:" + host + "\n", "host", "UNSIGNED-PAYLOAD"}, "\n")
	hashed := sha256.Sum256([]byte(canonical))
	toSign := strings.Join([]string{"AWS4-HMAC-SHA256", stamp, scope, hex.EncodeToString(hashed[:])}, "\n")

	k := hmacSHA256([]byte("AWS4"+t.Secret), date)
	k = hmacSHA256(k, t.Region)
	k = hmacSHA256(k, "s3")
	k = hmacSHA256(k, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(k, toSign))

	return scheme + "://" + host + canonicalPath + "?" + canonicalQuery + "&X-Amz-Signature=" + signature
}

func hmacSHA256(key []byte, data string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(data))
	return m.Sum(nil)
}

// encodeQuery sorts and percent-encodes the parameters the way SigV4 requires (space is %20, not +).
func encodeQuery(q map[string]string) string {
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, len(keys))
	for i, k := range keys {
		parts[i] = awsEscape(k) + "=" + awsEscape(q[k])
	}
	return strings.Join(parts, "&")
}

// encodePath escapes each segment of an object path and keeps the slashes.
func encodePath(p string) string {
	segments := strings.Split(p, "/")
	for i, s := range segments {
		segments[i] = awsEscape(s)
	}
	return strings.Join(segments, "/")
}

func awsEscape(s string) string {
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}
