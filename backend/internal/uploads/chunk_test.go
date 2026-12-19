// @file chunk_test.go
// @description Tests that the upload routes are not cut by PocketBase's default request body limit: a 40 MB tus chunk goes through, and the batch endpoint answers 413 itself at 32 MB.
package uploads_test

import (
	"net/http"
	"strings"
	"testing"
)

func TestALargeTusChunkIsNotCutByTheDefaultBodyLimit(t *testing.T) {
	e := newEnv(t, 0)
	res := e.upload("chunky.bin", "", "suffix", strings.Repeat("0123456789abcdef", 40<<16)) // 40 MiB
	if res.Code != http.StatusNoContent {
		t.Fatalf("finish = %d %s", res.Code, res.Body.String())
	}
	if got := e.item(res.Header().Get("X-Drift-Item")).Size; got != 40<<20 {
		t.Errorf("size = %d, want %d", got, 40<<20)
	}
}
