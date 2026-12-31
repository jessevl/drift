// @file known_test.go
// @description Tests POST /api/uploads/known (new, taken, maybe and same files, the date a known photo takes, limits and access) and that a file with the same bytes is skipped whatever its type.
package uploads_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"drift/internal/testutil"
	"drift/internal/uploads"
)

func sha(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

func (e *env) known(token string, files []map[string]any) (int, []uploads.KnownResult) {
	e.t.Helper()
	body, _ := json.Marshal(map[string]any{"workspace": e.ws.Id, "parent": "root", "files": files})
	rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/known", Token: token, Body: string(body), ContentType: "application/json"})
	var out struct {
		Files []uploads.KnownResult `json:"files"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out.Files
}

func TestKnownTellsFilesApart(t *testing.T) {
	e := newEnv(t, 0)
	item := e.sendAs(e.member, e.ws.Id, firstID, "Notes.txt", "suffix", "hello").Item
	code, got := e.known(e.member, []map[string]any{
		{"name": "other.txt", "size": 5},
		{"name": "notes.TXT", "size": 9},
		{"name": "Notes.txt", "size": 5},
		{"name": "Notes.txt", "size": 5, "sha256": sha("world")},
		{"name": "Notes.txt", "size": 5, "sha256": strings.ToUpper(sha("hello"))},
		{"name": "", "size": 5},
	})
	want := []uploads.KnownState{uploads.KnownNew, uploads.KnownTaken, uploads.KnownMaybe, uploads.KnownTaken, uploads.KnownSame, uploads.KnownNew}
	if code != http.StatusOK || len(got) != len(want) {
		t.Fatalf("known = %d %+v", code, got)
	}
	for i, r := range got {
		if r.State != want[i] {
			t.Errorf("file %d = %s, want %s", i, r.State, want[i])
		}
	}
	if got[4].Item != item || got[4].Name != "Notes.txt" {
		t.Errorf("the same file = %+v, want item %s", got[4], item)
	}
}

func TestKnownGivesAPhotoItsDate(t *testing.T) {
	e := newEnv(t, 0)
	const photo = "\x89PNG\r\n\x1a\n a picture"
	item := e.sendAs(e.member, e.ws.Id, firstID, "IMG_1.png", "suffix", photo).Item
	at := time.Date(2023, 7, 14, 9, 30, 15, 0, time.UTC).UnixMilli()
	file := map[string]any{"name": "IMG_1.png", "size": len(photo), "modified": at}
	e.known(e.member, []map[string]any{file})
	if taken, created := e.takenAt(item); !strings.HasPrefix(taken, created[:16]) {
		t.Errorf("a match of name and size alone moved the date to %q", taken)
	}
	file["sha256"] = sha(photo)
	if _, got := e.known(e.member, []map[string]any{file}); got[0].State != uploads.KnownSame {
		t.Fatalf("known = %+v", got)
	}
	if taken, _ := e.takenAt(item); taken != "2023-07-14 09:30:15.000Z" {
		t.Errorf("takenAt = %q, want the modified time", taken)
	}
}

func TestKnownRefusesOutsidersAndHugeRequests(t *testing.T) {
	e := newEnv(t, 0)
	one := []map[string]any{{"name": "a", "size": 1}}
	if code, _ := e.known(e.outsider, one); code != http.StatusForbidden {
		t.Errorf("an outsider = %d", code)
	}
	if code, _ := e.known("", one); code != http.StatusUnauthorized {
		t.Errorf("nobody = %d", code)
	}
	if code, _ := e.known(e.member, nil); code != http.StatusBadRequest {
		t.Errorf("no files = %d", code)
	}
	many := make([]map[string]any, uploads.MaxKnownFiles+1)
	for i := range many {
		many[i] = map[string]any{"name": fmt.Sprint(i), "size": 1}
	}
	if code, _ := e.known(e.member, many); code != http.StatusBadRequest {
		t.Errorf("too many files = %d", code)
	}
}

func TestAnyFileWithTheSameBytesIsSkipped(t *testing.T) {
	e := newEnv(t, 0)
	item := e.sendAs(e.member, e.ws.Id, firstID, "report.txt", "suffix", "text").Item
	if res := e.sendAs(e.member, e.ws.Id, secondID, "report.txt", "ask", "text"); res.Status != uploads.Skipped || res.Item != item {
		t.Errorf("the same bytes = %+v, want skipped", res)
	}
	if res := e.sendAs(e.member, e.ws.Id, secondID, "report.txt", "ask", "TEXT"); res.Code != http.StatusConflict {
		t.Errorf("other bytes = %+v, want 409", res)
	}
}

func TestSkipIsAnsweredBeforeTheBytesOfAResumableUpload(t *testing.T) {
	e := newEnv(t, 0)
	item := e.sendAs(e.member, e.ws.Id, firstID, "a.bin", "suffix", "one").Item
	meta := e.meta("a.bin", "", "skip")
	meta["id"] = secondID
	create, _ := e.tus(e.member, meta, []byte("another"))
	if create.Code != http.StatusConflict || create.Header().Get(uploads.HeaderStatus) != "skipped" || create.Header().Get(uploads.HeaderItem) != item {
		t.Errorf("skip = %d %v, want 409 with the skipped outcome", create.Code, create.Header())
	}
}
