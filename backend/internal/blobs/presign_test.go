// @file presign_test.go
// @description Tests the S3 pre-signed URL against the worked example in AWS's Signature V4 documentation, and the path-style and disposition variants.
package blobs

import (
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestPresignMatchesTheAWSDocumentationExample(t *testing.T) {
	target := S3Target{Bucket: "examplebucket", Region: "us-east-1", Endpoint: "s3.amazonaws.com", AccessKey: "AKIAIOSFODNN7EXAMPLE", Secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"}
	now := time.Date(2013, 5, 24, 0, 0, 0, 0, time.UTC)
	got := PresignGET(target, "test.txt", "", now, 86400*time.Second)
	const want = "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256" +
		"&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z" +
		"&X-Amz-Expires=86400&X-Amz-SignedHeaders=host" +
		"&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
	if got != want {
		t.Fatalf("url:\n%s\nwant:\n%s", got, want)
	}
}

func TestPresignSupportsPathStyleEndpointsAndSignsTheDisposition(t *testing.T) {
	target := S3Target{Bucket: "drift", Region: "eu-west-1", Endpoint: "http://minio.local:9000/", AccessKey: "key", Secret: "secret", ForcePathStyle: true}
	got := PresignGET(target, "blobs/ab/abcdef", `attachment; filename="a b.txt"`, time.Unix(1_700_000_000, 0), 15*time.Minute)
	u, err := url.Parse(got)
	if err != nil {
		t.Fatal(err)
	}
	if u.Scheme != "http" || u.Host != "minio.local:9000" || u.Path != "/drift/blobs/ab/abcdef" {
		t.Errorf("url = %s", got)
	}
	q := u.Query()
	if q.Get("response-content-disposition") != `attachment; filename="a b.txt"` || q.Get("X-Amz-Expires") != "900" || len(q.Get("X-Amz-Signature")) != 64 {
		t.Errorf("query = %v", q)
	}
	if strings.Contains(got, "+") {
		t.Errorf("a space must be %%20, got %s", got)
	}
}
