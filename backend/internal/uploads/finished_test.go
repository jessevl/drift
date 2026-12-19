// @file finished_test.go
// @description A HEAD on a tus upload whose last PATCH already ran answers the full offset and the item headers, so a client that lost the response finishes without sending the file again; other users and unknown ids get the normal 404.
package uploads_test

import (
	"net/http"
	"testing"

	"drift/internal/testutil"
	"drift/internal/uploads"
)

func TestHeadOfAFinishedUploadReturnsTheFullOffset(t *testing.T) {
	e := newEnv(t, 0)
	create, finish := e.tus(e.member, e.meta("lost.txt", "", "suffix"), []byte("twelve bytes"))
	if finish == nil || finish.Code != http.StatusNoContent {
		t.Fatalf("upload failed: %d", create.Code)
	}
	location := create.Header().Get("Location")
	head := func(token string) (code int, h http.Header) {
		res := e.s.Do(testutil.Request{Method: http.MethodHead, URL: location, Token: token, Headers: map[string]string{"Tus-Resumable": "1.0.0"}})
		return res.Code, res.Header()
	}

	code, h := head(e.member)
	if code != http.StatusOK {
		t.Fatalf("HEAD = %d, want 200", code)
	}
	if h.Get("Upload-Offset") != "12" || h.Get("Upload-Length") != "12" {
		t.Errorf("offset %q of %q, want the full 12", h.Get("Upload-Offset"), h.Get("Upload-Length"))
	}
	for _, name := range []string{uploads.HeaderStatus, uploads.HeaderItem, uploads.HeaderName} {
		if h.Get(name) != finish.Header().Get(name) || h.Get(name) == "" {
			t.Errorf("%s = %q, the last PATCH said %q", name, h.Get(name), finish.Header().Get(name))
		}
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE name LIKE 'lost%'", nil); n != 1 {
		t.Errorf("items named lost* = %d, want 1", n)
	}

	if code, _ := head(e.outsider); code == http.StatusOK {
		t.Error("someone else learned about the upload")
	}
	res := e.s.Do(testutil.Request{Method: http.MethodHead, URL: uploads.BasePath + "nosuchupload", Token: e.member, Headers: map[string]string{"Tus-Resumable": "1.0.0"}})
	if res.Code != http.StatusNotFound {
		t.Errorf("HEAD of an unknown upload = %d, want 404", res.Code)
	}
}
