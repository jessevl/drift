// @file ask_test.go
// @description Tests the "ask" conflict mode: a taken name is refused with 409 before any byte is sent (tus) or stored (batch).
package uploads_test

import (
	"net/http"
	"strings"
	"testing"

	"drift/internal/uploads"
)

func TestAskRefusesATakenNameBeforeAnyByteIsSent(t *testing.T) {
	e := newEnv(t, 0)
	e.upload("taken.txt", "", "suffix", "one")

	create, _ := e.tus(e.member, e.meta("TAKEN.txt", "", "ask"), []byte("two"))
	if create.Code != http.StatusConflict || !strings.Contains(create.Body.String(), "already exists") {
		t.Fatalf("tus = %d %s, want 409", create.Code, create.Body.String())
	}
	if create, finish := e.tus(e.member, e.meta("free.txt", "", "ask"), []byte("two")); create.Code != http.StatusCreated || finish.Code != http.StatusNoContent {
		t.Errorf("a free name = %d / %d", create.Code, finish.Code)
	}

	rec := e.batch(e.member, map[string]string{"workspace": e.ws.Id, "conflict": "ask"}, map[string]string{"taken.txt": "x", "other.txt": "y"}, []string{"taken.txt", "other.txt"})
	got := decodeResults(t, rec)
	if got[0].Status != uploads.Failed || got[0].Code != http.StatusConflict || got[1].Status != uploads.Created {
		t.Errorf("batch results = %+v", got)
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE name LIKE 'taken%'", nil); n != 1 {
		t.Errorf("the refused uploads must create nothing, found %d", n)
	}
}
