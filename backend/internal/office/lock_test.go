// @file lock_test.go
// @description Tests the editor's lock, heartbeat and release: who gets to edit, the read-only answer naming the holder, the refusals of other writers (upload replace, version restore, WebDAV PUT), the lock's expiry and retaking, a WebDAV desktop lock opening the file read-only, and the authorization checks.
package office_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/officelock"
	"drift/internal/testutil"
	"drift/internal/uploads"
	"drift/internal/webdav"
)

func TestLockSaveRelease(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("Plan.docx", []byte("v1"))
	member, owner := testutil.Token(t, h.member), testutil.Token(t, h.owner)

	// Only the three formats the editor opens can be locked through it.
	for _, name := range []string{"notes.txt", "letter.odt", "old.doc"} {
		other := h.newFile(name, []byte("v1"))
		if res := h.call("POST", "/api/items/"+other.Id+"/office-lock", member, `{}`); res.Code != http.StatusBadRequest {
			t.Errorf("lock on %s: %d %s", name, res.Code, res.Body)
		}
	}
	before := h.versions(a)

	out := h.lock(a, member)
	lock, _ := out["lock"].(string)
	if out["mode"] != "edit" || !strings.HasPrefix(lock, officelock.IDPrefix) || out["version"] != a.GetString("currentVersion") {
		t.Fatalf("lock: %v", out)
	}
	// Someone else, and the same person in a second window, get the file read-only with a name.
	if other := h.lock(a, owner); other["mode"] != "view" || other["holder"] != "member@example.com" || other["self"] != false ||
		other["message"] != "Being edited in the document editor by member@example.com" {
		t.Errorf("other: %v", other)
	}
	if again := h.lock(a, member); again["mode"] != "view" || again["self"] != true {
		t.Errorf("second window: %v", again)
	}
	// Presence: the Editing chip lists the member.
	editing := h.api("GET", "/api/office/editing?workspace="+h.ws.Id, owner, "")["items"].(map[string]any)
	if list, _ := editing[a.Id].([]any); len(list) != 1 {
		t.Errorf("editing: %v", editing)
	}

	// Saves of one session: one version, labelled, moved to the newest bytes.
	opened := a.GetString("currentVersion")
	first := h.save(a, member, lock, opened, "v2")
	if first.Code != http.StatusOK {
		t.Fatalf("save: %d %s", first.Code, first.Body)
	}
	session := jsonBody(t, first)["version"].(string)
	second := h.save(a, member, lock, session, "v3")
	if second.Code != http.StatusOK || jsonBody(t, second)["version"] != session {
		t.Fatalf("second save: %d %s", second.Code, second.Body)
	}
	if n := h.versions(a); n != before+1 {
		t.Errorf("versions %d, want %d", n, before+1)
	}
	if h.count("SELECT COUNT(*) FROM file_versions WHERE id = {:v} AND label = {:l}", dbx.Params{"v": session, "l": officelock.VersionLabel}) != 1 {
		t.Errorf("the session version is labelled %q", officelock.VersionLabel)
	}
	if h.count("SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'versioned'", dbx.Params{"i": a.Id}) != 1 {
		t.Errorf("one versioned activity row per session")
	}
	v3 := h.currentSHA(a)

	// The wrong expected version, someone else's lock, a missing lock.
	if rec := h.save(a, member, lock, opened, "v4"); rec.Code != http.StatusConflict {
		t.Errorf("stale ifVersion: %d %s", rec.Code, rec.Body)
	}
	if rec := h.save(a, owner, lock, "", "v4"); rec.Code != http.StatusConflict || jsonBody(t, rec)["holder"] != "member@example.com" {
		t.Errorf("another person's lock: %d %s", rec.Code, rec.Body)
	}
	if rec := h.save(a, member, "", "", "v4"); rec.Code != http.StatusBadRequest {
		t.Errorf("no lock: %d", rec.Code)
	}
	if rec := h.save(a, member, "not-an-editor-lock", "", "v4"); rec.Code != http.StatusBadRequest {
		t.Errorf("a lock id of another shape: %d", rec.Code)
	}
	if h.currentSHA(a) != v3 {
		t.Errorf("a refused save changed the file")
	}

	// Release: the lock and the presence go; the next save (the lock taken again) starts a new version.
	if rec := h.release(a, member, lock); rec.Code != http.StatusNoContent {
		t.Fatalf("release: %d %s", rec.Code, rec.Body)
	}
	if l, _ := officelock.Current(h.s.App.DB(), a.Id, h.sinceStart); l != nil {
		t.Errorf("lock still held: %+v", l)
	}
	if h.count("SELECT COUNT(*) FROM office_sessions WHERE item = {:i}", dbx.Params{"i": a.Id}) != 0 {
		t.Errorf("presence kept after release")
	}
	if rec := h.save(a, member, lock, session, "v5"); rec.Code != http.StatusOK || jsonBody(t, rec)["version"] == session {
		t.Errorf("save after release: %d %s", rec.Code, rec.Body)
	}
	if n := h.versions(a); n != before+2 {
		t.Errorf("versions %d, want %d", n, before+2)
	}
}

// Uploads that replace the file, version restores and WebDAV writes are refused while the editor holds it, and work
// again once it is released.
func TestLockRefusesOtherWriters(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.docx", []byte("v1"))
	member := testutil.Token(t, h.member)
	lock := h.lockID(a, member)
	session := jsonBody(t, h.save(a, member, lock, a.GetString("currentVersion"), "v2"))["version"].(string)
	var older string
	if err := h.s.App.DB().NewQuery("SELECT id FROM file_versions WHERE item = {:i} AND id != {:v}").Bind(dbx.Params{"i": a.Id, "v": session}).Row(&older); err != nil {
		t.Fatal(err)
	}

	rec := h.call("POST", "/api/items/"+a.Id+"/versions/"+older+"/restore", testutil.Token(t, h.owner), "")
	if rec.Code != http.StatusConflict || jsonBody(t, rec)["message"] != "Being edited in the document editor by member@example.com." {
		t.Errorf("restore: %d %s", rec.Code, rec.Body)
	}

	_, pass, err := webdav.NewPasswords(h.s.App).Create(h.owner.Id, "test")
	if err != nil {
		t.Fatal(err)
	}
	davPut := func() int {
		return h.s.Do(testutil.Request{Method: "PUT", URL: "/dav/" + h.ws.Id + "/a.docx", Body: "from desktop", ContentType: "application/octet-stream",
			Headers: map[string]string{"Authorization": basicAuth(h.owner.Email(), pass)}}).Code
	}
	if code := davPut(); code != http.StatusLocked {
		t.Errorf("webdav put: %d", code)
	}

	svc := &uploads.Service{App: h.s.App, Store: h.store}
	staged := filepath.Join(t.TempDir(), "up.bin")
	if err := os.WriteFile(staged, []byte("replacement"), 0o600); err != nil {
		t.Fatal(err)
	}
	in := uploads.Input{Workspace: h.ws.Id, Name: "a.docx", Conflict: uploads.Replace, Actor: h.owner.Id, Path: staged}
	res, err := svc.Complete(context.Background(), in)
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != uploads.Failed || res.Code != http.StatusConflict || !strings.Contains(res.Error, "Being edited in the document editor") {
		t.Fatalf("replace while locked: %+v", res)
	}
	if h.versions(a) != 2 {
		t.Error("a refused replace must add no version")
	}

	// After the release all of them work again.
	h.release(a, member, lock)
	if res, err = svc.Complete(context.Background(), in); err != nil || res.Status != uploads.Replaced {
		t.Fatalf("replace after release: %+v %v", res, err)
	}
	if code := davPut(); code >= 300 {
		t.Errorf("webdav put after release: %d", code)
	}
}

func TestLockHeartbeatAndExpiry(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.xlsx", []byte("v1"))
	member, owner := testutil.Token(t, h.member), testutil.Token(t, h.owner)
	lock := h.lockID(a, member)

	var expires string
	if err := h.s.App.DB().NewQuery("SELECT expires FROM office_locks WHERE item = {:i}").Bind(dbx.Params{"i": a.Id}).Row(&expires); err != nil {
		t.Fatal(err)
	}
	if life := officelock.Parse(expires).Sub(h.sinceStart); life < officelock.Lifetime || life > officelock.Lifetime+time.Minute {
		t.Errorf("the lock lives %v", life)
	}
	if out := h.api("POST", "/api/items/"+a.Id+"/office-lock/refresh", member, `{"lock":"`+lock+`"}`); len(out["editors"].([]any)) != 1 {
		t.Errorf("heartbeat: %v", out)
	}

	// The tab died: the lock lapses by itself and someone else can edit; the old heartbeat learns who has it now.
	h.exec("UPDATE office_locks SET expires = '2020-01-01 00:00:00.000Z' WHERE item = {:i}", dbx.Params{"i": a.Id})
	if out := h.lock(a, owner); out["mode"] != "edit" {
		t.Fatalf("after expiry: %v", out)
	}
	rec := h.call("POST", "/api/items/"+a.Id+"/office-lock/refresh", member, `{"lock":"`+lock+`"}`)
	if rec.Code != http.StatusConflict || jsonBody(t, rec)["holder"] != "owner@example.com" {
		t.Errorf("lost lock: %d %s", rec.Code, rec.Body)
	}
	// A lapsed lock nobody took is taken again by the heartbeat.
	b := h.newFile("b.xlsx", []byte("v1"))
	lockB := h.lockID(b, member)
	h.exec("DELETE FROM office_locks WHERE item = {:i}", dbx.Params{"i": b.Id})
	h.api("POST", "/api/items/"+b.Id+"/office-lock/refresh", member, `{"lock":"`+lockB+`"}`)
	if l, _ := officelock.Current(h.s.App.DB(), b.Id, h.sinceStart); l == nil || l.ID != lockB {
		t.Errorf("not taken again: %+v", l)
	}
	// A stranger's release changes nothing; an outsider is refused; a trashed file is gone.
	h.release(b, owner, lockB)
	if l, _ := officelock.Current(h.s.App.DB(), b.Id, h.sinceStart); l == nil {
		t.Errorf("someone else's release freed the lock")
	}
	outsider := testutil.Token(t, testutil.CreateUser(t, h.s.App, "x@example.com"))
	if rec := h.call("POST", "/api/items/"+b.Id+"/office-lock", outsider, `{}`); rec.Code != http.StatusForbidden {
		t.Errorf("outsider: %d", rec.Code)
	}
	h.exec("UPDATE items SET deleted = '2026-01-01 00:00:00.000Z' WHERE id = {:i}", dbx.Params{"i": b.Id})
	if rec := h.call("POST", "/api/items/"+b.Id+"/office-lock", member, `{}`); rec.Code != http.StatusNotFound {
		t.Errorf("trashed: %d", rec.Code)
	}
}

// A file a desktop client has locked over WebDAV opens read-only with a notice, and frees up when it unlocks.
func TestWebDAVLockOpensReadOnly(t *testing.T) {
	h := newHarness(t)
	file := h.newFile("Plan.docx", []byte("v1"))
	other := h.newFile("Other.docx", []byte("v1"))
	user := testutil.Token(t, h.member)

	ts := httptest.NewServer(h.s.Handler())
	t.Cleanup(ts.Close)
	_, pass, err := webdav.NewPasswords(h.s.App).Create(h.member.Id, "desktop")
	if err != nil {
		t.Fatal(err)
	}
	dav := func(method, name string, headers map[string]string, body string) *http.Response {
		req, _ := http.NewRequest(method, ts.URL+"/dav/"+h.ws.Id+name, strings.NewReader(body))
		req.SetBasicAuth(h.member.Email(), pass)
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res
	}

	lockinfo := `<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner>desktop</D:owner></D:lockinfo>`
	res := dav("LOCK", "/Plan.docx", map[string]string{"Timeout": "Second-60"}, lockinfo)
	if res.StatusCode != 200 {
		t.Fatalf("LOCK = %d", res.StatusCode)
	}
	token := strings.Trim(res.Header.Get("Lock-Token"), "<>")

	if out := h.lock(file, user); out["mode"] != "view" || out["notice"] == nil || out["lock"] != nil {
		t.Fatalf("a WebDAV lock must open the file read-only with a notice: %v", out)
	}
	if got := h.lock(other, user); got["mode"] != "edit" {
		t.Errorf("a lock on one file must not affect another: %v", got)
	}
	if res := dav("UNLOCK", "/Plan.docx", map[string]string{"Lock-Token": "<" + token + ">"}, ""); res.StatusCode != 204 {
		t.Fatalf("UNLOCK = %d", res.StatusCode)
	}
	if out := h.lock(file, user); out["mode"] != "edit" {
		t.Errorf("after UNLOCK the file opens for editing again: %v", out)
	}
}
