//go:build long

// @file long_test.go
// @description Nightly test: a 5 GB resumable upload is cut in half, the server restarts (the handlers start over, the data directory stays), and the upload resumes from the stored offset and ends with the right size and SHA-256. Run with `go test -tags long ./internal/uploads`; CI runs it every night. DRIFT_LONG_UPLOAD_MB shrinks it for a quick local check.
package uploads_test

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/uploads"
)

// patternStream yields n bytes of a repeating pattern without allocating them, and hashes what it yields.
type patternStream struct {
	left int64
	pos  int64
	hash io.Writer
}

func (p *patternStream) Read(b []byte) (int, error) {
	if p.left <= 0 {
		return 0, io.EOF
	}
	n := int64(len(b))
	if n > p.left {
		n = p.left
	}
	for i := int64(0); i < n; i++ {
		b[i] = byte((p.pos + i) * 31 >> 3)
	}
	p.hash.Write(b[:n])
	p.pos += n
	p.left -= n
	return int(n), nil
}

func TestFiveGigabyteUploadResumesAfterAServerRestart(t *testing.T) {
	size := int64(5) << 30
	if mb := os.Getenv("DRIFT_LONG_UPLOAD_MB"); mb != "" {
		n, err := strconv.ParseInt(mb, 10, 64)
		if err != nil || n < 2 {
			t.Fatalf("DRIFT_LONG_UPLOAD_MB = %q", mb)
		}
		size = n << 20
	}
	half := size / 2

	e := newEnv(t, 0)
	srv := httptest.NewServer(e.s.Handler())
	defer srv.Close()

	meta := "workspace " + base64.StdEncoding.EncodeToString([]byte(e.ws.Id)) + ",name " + base64.StdEncoding.EncodeToString([]byte("huge.bin")) + ",conflict " + base64.StdEncoding.EncodeToString([]byte("suffix"))
	do := func(req *http.Request) *http.Response {
		t.Helper()
		req.Header.Set("Authorization", e.member)
		req.Header.Set("Tus-Resumable", "1.0.0")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", req.Method, req.URL, err)
		}
		return res
	}

	create, _ := http.NewRequest(http.MethodPost, srv.URL+uploads.BasePath, nil)
	create.Header.Set("Upload-Length", fmt.Sprint(size))
	create.Header.Set("Upload-Metadata", meta)
	res := do(create)
	res.Body.Close()
	if res.StatusCode != http.StatusCreated {
		t.Fatalf("create = %d", res.StatusCode)
	}
	location := res.Header.Get("Location")

	hasher := sha256.New()
	stream := &patternStream{left: size, hash: hasher}
	send := func(offset, length int64) *http.Response {
		req, _ := http.NewRequest(http.MethodPatch, srv.URL+location, io.LimitReader(stream, length))
		req.ContentLength = length
		req.Header.Set("Content-Type", "application/offset+octet-stream")
		req.Header.Set("Upload-Offset", fmt.Sprint(offset))
		return do(req)
	}

	first := send(0, half)
	first.Body.Close()
	if first.StatusCode != http.StatusNoContent {
		t.Fatalf("first half = %d", first.StatusCode)
	}

	e.s.Restart(t)

	head, _ := http.NewRequest(http.MethodHead, srv.URL+location, nil)
	res = do(head)
	res.Body.Close()
	if got := res.Header.Get("Upload-Offset"); got != fmt.Sprint(half) {
		t.Fatalf("after the restart the server holds %s bytes, want %d", got, half)
	}

	second := send(half, size-half)
	second.Body.Close()
	if second.StatusCode != http.StatusNoContent || second.Header.Get(uploads.HeaderStatus) != "created" {
		t.Fatalf("second half = %d %v", second.StatusCode, second.Header)
	}

	item := e.item(second.Header.Get(uploads.HeaderItem))
	if item.Size != size {
		t.Errorf("item size = %d, want %d", item.Size, size)
	}
	var sha string
	if err := e.s.App.DB().NewQuery("SELECT sha256 FROM blobs WHERE workspace = {:ws}").Bind(dbx.Params{"ws": e.ws.Id}).Row(&sha); err != nil {
		t.Fatal(err)
	}
	if want := hex.EncodeToString(hasher.Sum(nil)); sha != want {
		t.Errorf("stored hash = %s, want %s", sha, want)
	}
}
