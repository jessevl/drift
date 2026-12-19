// @file save_test.go
// @description Tests the editor's save: one version per editing session (and its three closings), identical content, the quota (also for a chunked body) and the size cap, concurrent saves under one lock, and editor versions expiring like any other.
package office_test

import (
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/office"
	"drift/internal/officelock"
	"drift/internal/testutil"
	"drift/internal/versions"
)

func TestOneVersionPerEditingSession(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.docx", []byte("v1"))
	member := testutil.Token(t, h.member)
	wsUsed := func() int64 {
		var n int64
		if err := h.s.App.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:w}").Bind(dbx.Params{"w": h.ws.Id}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	lock := h.lockID(a, member)
	for i := 2; i <= 6; i++ {
		if rec := h.save(a, member, lock, "", fmt.Sprintf("version %d", i)); rec.Code != http.StatusOK {
			t.Fatalf("save %d: %d %s", i, rec.Code, rec.Body)
		}
	}
	if n := h.versions(a); n != 2 {
		t.Fatalf("five saves in one session should leave the original and one editor version, got %d", n)
	}
	list, err := versions.List(h.s.App.DB(), a.Id)
	if err != nil {
		t.Fatal(err)
	}
	if list[0].Label != officelock.VersionLabel || !list[0].Current || list[0].CreatedBy != h.member.Id || list[0].Size != int64(len("version 6")) {
		t.Errorf("newest version: %+v", list[0])
	}
	item := h.reload(a)
	if item.GetInt("size") != len("version 6") || item.GetString("updatedBy") != h.member.Id {
		t.Errorf("item size %d", item.GetInt("size"))
	}
	if got := h.currentBytes(a); got != "version 6" {
		t.Errorf("content %q", got)
	}
	// Earlier blobs of the session lost their references (the garbage collector removes them later); the live ones are held.
	if refs := h.count("SELECT COUNT(*) FROM blobs WHERE refCount > 0 AND workspace = {:w}", dbx.Params{"w": h.ws.Id}); refs != 2 {
		t.Errorf("blobs with references: %d", refs)
	}
	if h.count("SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'versioned' AND data LIKE '%\"editor\":\"office\"%'", dbx.Params{"i": a.Id}) != 1 {
		t.Error("expected one versioned activity row marked editor=office")
	}
	if used := wsUsed(); used < int64(len("v1")+len("version 6")) {
		t.Errorf("storageUsed %d", used)
	}
}

func TestEditingSessionClosings(t *testing.T) {
	setup := func(t *testing.T) (*harness, string, string, *core.Record) {
		h := newHarness(t)
		a := h.newFile("a.docx", []byte("v1"))
		member := testutil.Token(t, h.member)
		lock := h.lockID(a, member)
		if rec := h.save(a, member, lock, "", "s1-a"); rec.Code != http.StatusOK {
			t.Fatal(rec.Code)
		}
		if h.versions(a) != 2 {
			t.Fatal("expected 2 versions")
		}
		return h, member, lock, a
	}
	t.Run("release", func(t *testing.T) {
		h, member, lock, a := setup(t)
		h.release(a, member, lock)
		next := h.lockID(a, member)
		h.save(a, member, next, "", "s2-a")
		if n := h.versions(a); n != 3 {
			t.Errorf("a new session after the release starts a new version, got %d versions", n)
		}
	})
	t.Run("lock expiry", func(t *testing.T) {
		h, member, _, a := setup(t)
		h.exec("UPDATE office_locks SET expires = '2020-01-01 00:00:00.000Z' WHERE item = {:i}", dbx.Params{"i": a.Id})
		next := h.lockID(a, member)
		h.save(a, member, next, "", "s2-a")
		if n := h.versions(a); n != 3 {
			t.Errorf("got %d versions", n)
		}
	})
	t.Run("thirty minutes after the first save", func(t *testing.T) {
		h, member, lock, a := setup(t)
		old := officelock.Format(time.Now().Add(-office.SessionMaxAge - time.Minute))
		h.exec("UPDATE office_locks SET sessionStart = {:s} WHERE item = {:i}", dbx.Params{"s": old, "i": a.Id})
		if r := h.save(a, member, lock, "", "s1-b"); r.Code != http.StatusOK {
			t.Fatal(r.Code)
		}
		if n := h.versions(a); n != 3 {
			t.Errorf("got %d versions", n)
		}
		if r := h.save(a, member, lock, "", "s1-c"); r.Code != http.StatusOK || h.versions(a) != 3 {
			t.Errorf("the new version continues the session: %d versions", h.versions(a))
		}
	})
}

func TestIdenticalContentAddsNothing(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.docx", []byte("same"))
	member := testutil.Token(t, h.member)
	rec := h.save(a, member, h.lockID(a, member), "", "same")
	if rec.Code != http.StatusOK || h.versions(a) != 1 {
		t.Fatalf("%d, %d versions", rec.Code, h.versions(a))
	}
	if jsonBody(t, rec)["version"] != a.GetString("currentVersion") {
		t.Errorf("the answer names the unchanged version: %s", rec.Body)
	}
}

func TestSaveQuotaAndSizeCap(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.docx", []byte("v1"))
	member := testutil.Token(t, h.member)
	lock := h.lockID(a, member)

	h.exec("UPDATE workspaces SET quotaBytes = 10, storageUsed = 5 WHERE id = {:w}", dbx.Params{"w": h.ws.Id})
	long := "this is much longer than the free space"
	if rec := h.save(a, member, lock, "", long); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("quota: %d %s", rec.Code, rec.Body)
	}
	if h.versions(a) != 1 || h.currentBytes(a) != "v1" {
		t.Error("a refused save must change nothing")
	}
	// A chunked body has no Content-Length: the quota is enforced while the body streams in.
	if rec := h.saveRaw(a, member, lock, "", long, true); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("chunked quota: %d %s", rec.Code, rec.Body)
	}
	if h.versions(a) != 1 || h.currentBytes(a) != "v1" {
		t.Error("a refused chunked save must change nothing")
	}
	if rec := h.saveRaw(a, member, lock, "", "fits", true); rec.Code != http.StatusOK {
		t.Fatalf("chunked save within the quota: %d %s", rec.Code, rec.Body)
	}

	office.SetMaxBytes(t, 1<<10)
	b := h.newFile("b.docx", []byte("v1"))
	h.exec("UPDATE workspaces SET quotaBytes = 0 WHERE id = {:w}", dbx.Params{"w": h.ws.Id})
	if rec := h.save(b, member, h.lockID(b, member), "", string(make([]byte, 1<<10+10))); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("size cap: %d %s", rec.Code, rec.Body)
	}
}

func TestConcurrentSavesWithOneLockMakeOneVersion(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.docx", []byte("v1"))
	member := testutil.Token(t, h.member)
	lock := h.lockID(a, member)
	var wg sync.WaitGroup
	codes := make([]int, 6)
	for i := range codes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i] = h.save(a, member, lock, "", fmt.Sprintf("content %d", i)).Code
		}()
	}
	wg.Wait()
	for i, c := range codes {
		if c != http.StatusOK {
			t.Errorf("save %d: %d", i, c)
		}
	}
	if n := h.versions(a); n != 2 {
		t.Errorf("got %d versions", n)
	}
	if h.count("SELECT COUNT(*) FROM blobs WHERE refCount < 0", nil) != 0 {
		t.Error("negative reference counts")
	}
}

func TestEditorVersionsExpireLikeAnyOther(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("a.docx", []byte("v1"))
	member := testutil.Token(t, h.member)
	lock := h.lockID(a, member)
	h.save(a, member, lock, "", "editor save")
	h.release(a, member, lock)
	h.save(a, member, h.lockID(a, member), "", "second session")
	if h.versions(a) != 3 {
		t.Fatalf("setup: %d versions", h.versions(a))
	}
	// A person's own label keeps a version forever; the editor's label does not.
	list, _ := versions.List(h.s.App.DB(), a.Id)
	if err := versions.SetLabel(h.s.App, a.Id, list[2].ID, "Before the rewrite"); err != nil {
		t.Fatal(err)
	}
	h.exec("UPDATE file_versions SET created = '2020-01-01 00:00:00.000Z' WHERE item = {:i}", dbx.Params{"i": a.Id})
	h.exec("UPDATE workspaces SET settings = {:s} WHERE id = {:w}", dbx.Params{"s": `{"versions":{"keep":1,"days":1}}`, "w": h.ws.Id})
	if _, err := versions.Prune(h.s.App, time.Now()); err != nil {
		t.Fatal(err)
	}
	left, _ := versions.List(h.s.App.DB(), a.Id)
	if len(left) != 2 {
		t.Fatalf("expected the current version and the person-labelled one, got %+v", left)
	}
}
