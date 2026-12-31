// @file repeat_test.go
// @description Tests that an upload sent twice under the id its client chose is stored once (batch, resumable and new version), and that a chosen id never reaches into what someone else uploaded.
package uploads_test

import (
	"bytes"
	"fmt"
	"mime/multipart"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/internal/uploads"
)

const (
	firstID  = "aaaaaaaaaaaaaa1"
	secondID = "aaaaaaaaaaaaaa2"
)

// sendAs posts one file in a batch under the given upload id.
func (e *env) sendAs(token, workspace, id, name, conflict, content string) uploads.Result {
	e.t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for _, f := range [][2]string{{"workspace", workspace}, {"parent", ""}, {"conflict", conflict}, {"id", id}} {
		_ = w.WriteField(f[0], f[1])
	}
	part, _ := w.CreateFormFile("files", name)
	_, _ = part.Write([]byte(content))
	_ = w.Close()
	rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: token, Body: buf.String(), ContentType: w.FormDataContentType()})
	if rec.Code != http.StatusOK {
		e.t.Fatalf("batch = %d %s", rec.Code, rec.Body.String())
	}
	return decodeResults(e.t, rec)[0]
}

func TestABatchSentAgainStoresNothingNew(t *testing.T) {
	e := newEnv(t, 0)
	for i := 0; i < 2; i++ {
		res := e.sendAs(e.member, e.ws.Id, firstID, "a.txt", "suffix", "hello")
		if res.Status != uploads.Created || res.Item != firstID || res.Name != "a.txt" {
			t.Fatalf("send %d = %+v", i+1, res)
		}
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE type = 'file'", nil); n != 1 {
		t.Errorf("%d files, want one", n)
	}
	// Another file of the same name is still a file of its own.
	if res := e.sendAs(e.member, e.ws.Id, secondID, "a.txt", "suffix", "hello"); res.Name != "a (2).txt" || res.Item != secondID {
		t.Errorf("another id = %+v", res)
	}
}

func TestAReplaceSentAgainAddsOneVersion(t *testing.T) {
	e := newEnv(t, 0)
	item := e.sendAs(e.member, e.ws.Id, firstID, "a.txt", "suffix", "one").Item
	for i := 0; i < 2; i++ {
		if res := e.sendAs(e.member, e.ws.Id, secondID, "a.txt", "replace", "two"); res.Status != uploads.Replaced || res.Item != item {
			t.Fatalf("replace %d = %+v", i+1, res)
		}
	}
	if n := e.count("SELECT COUNT(*) FROM file_versions WHERE item = {:id}", dbx.Params{"id": item}); n != 2 {
		t.Errorf("%d versions, want 2", n)
	}
}

func TestANativeFileSentAgainIsStoredOnce(t *testing.T) {
	e := newEnv(t, 0)
	const scene = `{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}`
	for i := 0; i < 2; i++ {
		if res := e.sendAs(e.member, e.ws.Id, firstID, "plan.excalidraw", "suffix", scene); res.Status != uploads.Created || res.Item != firstID || res.Type != "whiteboard" {
			t.Fatalf("send %d = %+v", i+1, res)
		}
	}
}

func TestAResumableUploadSentAgainIsAnsweredBeforeItsBytes(t *testing.T) {
	e := newEnv(t, 0)
	meta := e.meta("a.bin", "", "suffix")
	meta["id"] = firstID
	if _, finish := e.tus(e.member, meta, []byte("data")); finish == nil || finish.Header().Get(uploads.HeaderItem) != firstID {
		t.Fatalf("first upload = %+v", finish)
	}
	create, _ := e.tus(e.member, meta, []byte("data"))
	if create.Code != http.StatusConflict || create.Header().Get(uploads.HeaderStatus) != "created" || create.Header().Get(uploads.HeaderItem) != firstID {
		t.Errorf("second upload = %d %v", create.Code, create.Header())
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE type = 'file'", nil); n != 1 {
		t.Errorf("%d files, want one", n)
	}
}

func TestAChosenIDThatIsTakenElsewhereIsNotUsed(t *testing.T) {
	e := newEnv(t, 0)
	e.sendAs(e.member, e.ws.Id, firstID, "secret.txt", "suffix", "mine")
	other := e.count("SELECT COUNT(*) FROM workspaces WHERE name = 'Elsewhere'", nil)
	if other != 1 {
		t.Fatal("the outsider's workspace is missing")
	}
	var ws string
	if err := e.s.App.DB().NewQuery("SELECT id FROM workspaces WHERE name = 'Elsewhere'").Row(&ws); err != nil {
		t.Fatal(err)
	}
	res := e.sendAs(e.outsider, ws, firstID, "b.txt", "suffix", "theirs")
	if res.Status != uploads.Created || res.Item == firstID || res.Item == "" || res.Name != "b.txt" {
		t.Errorf("a taken id = %+v, want a new file under another id", res)
	}
	for _, bad := range []string{"short", "AAAAAAAAAAAAAAA", "aaaaaaaaaaaaaa' "} {
		if res := e.sendAs(e.member, e.ws.Id, bad, fmt.Sprintf("%d.txt", len(bad)), "suffix", bad); res.Status != uploads.Created || res.Item == bad {
			t.Errorf("id %q = %+v", bad, res)
		}
	}
}
