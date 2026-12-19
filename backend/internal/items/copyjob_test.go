// @file copyjob_test.go
// @description Tests the asynchronous copy over HTTP: a 5,000-item copy answers 202 with a job, reports progress, ends with correct counters and shared blobs; small copies stay synchronous; errors surface before a job is queued.
package items_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type jobWorld struct {
	*api
	manager *jobs.Manager
	store   *blobs.Store
}

func newJobWorld(t *testing.T) *jobWorld {
	var manager *jobs.Manager
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		manager = jobs.New(app, 2)
		manager.PollInterval = 20 * time.Millisecond
		items.RegisterCopyJob(app, manager)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			items.RegisterRoutes(se.Router)
			jobs.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	a := &api{t: t, s: s, member: testutil.Token(t, member), outsider: testutil.Token(t, outsider),
		ws: testutil.CreateWorkspace(t, s.App, member, "Team"), memberUser: member}
	if err := manager.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(manager.Stop)
	return &jobWorld{api: a, manager: manager, store: blobs.NewStore(s.App)}
}

// bulkPages inserts n small pages into a folder with plain SQL (the way a big import looks) and recounts.
func (j *jobWorld) bulkPages(folder string, n int) {
	j.t.Helper()
	var path string
	if err := j.s.App.DB().NewQuery("SELECT path FROM items WHERE id = {:id}").Bind(dbx.Params{"id": folder}).Row(&path); err != nil {
		j.t.Fatal(err)
	}
	db := j.s.App.NonconcurrentDB().(*dbx.DB)
	err := db.Transactional(func(tx *dbx.Tx) error {
		for i := 0; i < n; i++ {
			if _, err := tx.NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, created, updated, doc) VALUES ({:id}, {:ws}, 'page', {:p}, {:n}, {:path}, '', '', '{"b":1}')`).
				Bind(dbx.Params{"id": fmt.Sprintf("pg%013d", i), "ws": j.ws.Id, "p": folder, "n": fmt.Sprintf("page %d.dpage", i), "path": path + folder + "/"}).Execute(); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		j.t.Fatal(err)
	}
	if _, err := items.Recount(j.s.App, j.ws.Id); err != nil {
		j.t.Fatal(err)
	}
}

func (j *jobWorld) refCount(sha string) int64 {
	j.t.Helper()
	var n int64
	if err := j.s.App.DB().NewQuery("SELECT refCount FROM blobs WHERE workspace = {:w} AND sha256 = {:s}").Bind(dbx.Params{"w": j.ws.Id, "s": sha}).Row(&n); err != nil {
		j.t.Fatal(err)
	}
	return n
}

func TestLargeCopiesRunAsAJobWithProgress(t *testing.T) {
	j := newJobWorld(t)
	big := j.create("", "Big", "folder")
	sub := j.create(big, "Sub", "folder")
	const pages = 5000
	j.bulkPages(big, pages)

	// A file inside, so blob sharing is part of the picture.
	data := bytes.Repeat([]byte("shared bytes "), 100)
	blob, err := j.store.Ingest(context.Background(), j.ws.Id, bytes.NewReader(data), "text/plain")
	if err != nil {
		t.Fatal(err)
	}
	if err := j.s.App.RunInTransaction(func(tx core.App) error {
		_, _, err := items.CreateFile(tx, items.NewFile{Workspace: j.ws.Id, Parent: sub, Name: "data.txt", Mime: "text/plain", Blob: blob})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if n := j.refCount(blob.SHA256); n != 1 {
		t.Fatalf("refCount before = %d", n)
	}

	code, body := j.call("POST", "/api/items/copy", j.member, `{"ids":["`+big+`"],"target":"root"}`)
	if code != http.StatusAccepted {
		t.Fatalf("copy = %d %v, want 202", code, body)
	}
	jobID, _ := body["jobId"].(string)
	if jobID == "" || body["total"] != float64(pages+3) { // the folder, its subfolder, the file and the pages
		t.Fatalf("response = %v", body)
	}

	var status map[string]any
	sawProgress := false
	deadline := time.Now().Add(90 * time.Second)
	for time.Now().Before(deadline) {
		code, status = j.call("GET", "/api/jobs/"+jobID, j.member, "")
		if code != http.StatusOK {
			t.Fatalf("job status = %d %v", code, status)
		}
		if done, _ := status["done"].(float64); done > 0 && done < float64(pages) {
			sawProgress = true
		}
		if status["state"] == "done" || status["state"] == "failed" {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if status["state"] != "done" {
		t.Fatalf("job ended as %v", status)
	}
	if status["done"] != float64(pages+3) || status["total"] != float64(pages+3) {
		t.Errorf("final progress = %v of %v", status["done"], status["total"])
	}
	if !sawProgress {
		t.Log("no intermediate progress was observed (the copy was faster than the polling)")
	}

	result, _ := status["result"].(map[string]any)
	created, _ := result["items"].([]any)
	if len(created) != 1 {
		t.Fatalf("result = %v", status["result"])
	}
	copyID := created[0].(string)

	var children int
	if err := j.s.App.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:w} AND path LIKE {:p} AND deleted = ''").
		Bind(dbx.Params{"w": j.ws.Id, "p": "%/" + copyID + "/%"}).Row(&children); err != nil {
		t.Fatal(err)
	}
	if children != pages+2 { // the pages, the subfolder and the file
		t.Errorf("the copy has %d descendants, want %d", children, pages+2)
	}
	mismatches, err := items.CheckCounters(j.s.App, j.ws.Id)
	if err != nil || len(mismatches) != 0 {
		t.Fatalf("counters are off after the copy (%v): %v", err, mismatches)
	}
	var native int64
	if err := j.s.App.DB().NewQuery("SELECT nativeCount FROM items WHERE id = {:id}").Bind(dbx.Params{"id": copyID}).Row(&native); err != nil || native != pages {
		t.Errorf("nativeCount of the copy = %d (%v), want %d", native, err, pages)
	}
	if n := j.refCount(blob.SHA256); n != 2 {
		t.Errorf("refCount of the shared blob = %d, want 2 (no bytes were copied)", n)
	}
	var used int64
	if err := j.s.App.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:w}").Bind(dbx.Params{"w": j.ws.Id}).Row(&used); err != nil || used != blob.Size {
		t.Errorf("storageUsed = %d (%v), want %d", used, err, blob.Size)
	}
}

func TestSmallCopiesStaySynchronousAndJobsAreFollowedByMembersOnly(t *testing.T) {
	j := newJobWorld(t)
	page := j.create("", "Plan.dpage", "page")
	code, body := j.call("POST", "/api/items/copy", j.member, `{"ids":["`+page+`"],"target":"root"}`)
	if code != http.StatusOK || body["items"] == nil {
		t.Fatalf("small copy = %d %v, want 200 with items", code, body)
	}

	big := j.create("", "Big", "folder")
	j.bulkPages(big, 1001)
	// Validation happens before anything is queued.
	if code, _ := j.call("POST", "/api/items/copy", j.member, `{"ids":["`+big+`"],"target":"nope"}`); code != http.StatusNotFound {
		t.Errorf("copy to a missing folder = %d, want 404", code)
	}
	if code, _ := j.call("POST", "/api/items/copy", j.member, `{"ids":["`+big+`"],"target":"`+big+`"}`); code != http.StatusBadRequest {
		t.Errorf("copy into itself = %d, want 400", code)
	}
	if code, _ := j.call("POST", "/api/items/copy", j.outsider, `{"ids":["`+big+`"],"target":"root"}`); code != http.StatusForbidden {
		t.Errorf("outsider copy = %d, want 403", code)
	}
	var queued int
	if err := j.s.App.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = 'copy'").Row(&queued); err != nil || queued != 0 {
		t.Fatalf("%d copy jobs were queued by refused requests (%v)", queued, err)
	}

	code, body = j.call("POST", "/api/items/copy", j.member, `{"ids":["`+big+`"],"target":"root"}`)
	if code != http.StatusAccepted {
		t.Fatalf("copy = %d %v", code, body)
	}
	jobID := body["jobId"].(string)
	if code, _ := j.call("GET", "/api/jobs/"+jobID, j.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider following the job = %d, want 403", code)
	}
	if code, _ := j.call("GET", "/api/jobs/"+jobID, "", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous = %d, want 401", code)
	}
	if code, _ := j.call("GET", "/api/jobs/nope", j.member, ""); code != http.StatusNotFound {
		t.Errorf("unknown job = %d, want 404", code)
	}
}
