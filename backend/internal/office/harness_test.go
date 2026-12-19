// @file harness_test.go
// @description Test fixtures for the document editor's endpoints: a full server (server.Setup) with an owner, a member and a workspace, file creation, and helpers for the lock, the save and the database.
package office_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/config"
	"drift/internal/items"
	"drift/internal/office"
	"drift/internal/server"
	"drift/internal/testutil"
)

type harness struct {
	t          *testing.T
	s          *testutil.Server
	owner      *core.Record
	member     *core.Record
	ws         *core.Record
	store      *blobs.Store
	sinceStart time.Time
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	cfg := config.Config{FrontendDir: t.TempDir()}
	s := testutil.NewServer(t, func(app *tests.TestApp) { server.Setup(app, cfg, "test") })
	h := &harness{t: t, s: s, sinceStart: time.Now()}
	h.owner = testutil.CreateUser(t, s.App, "owner@example.com")
	h.member = testutil.CreateUser(t, s.App, "member@example.com")
	h.ws = testutil.CreateWorkspace(t, s.App, h.owner, "Team")
	testutil.AddMember(t, s.App, h.ws, h.member, "member")
	h.store = blobs.NewStore(s.App)
	return h
}

// newFile creates a file item with one version holding content.
func (h *harness) newFile(name string, content []byte) *core.Record {
	h.t.Helper()
	b, err := h.store.Ingest(context.Background(), h.ws.Id, bytes.NewReader(content), office.MimeFor(name, "application/octet-stream"))
	if err != nil {
		h.t.Fatal(err)
	}
	var id string
	err = h.s.App.RunInTransaction(func(tx core.App) error {
		var err error
		id, _, err = items.CreateFile(tx, items.NewFile{Workspace: h.ws.Id, Name: name, Mime: b.Mime, Actor: h.owner.Id, Blob: b})
		return err
	})
	if err != nil {
		h.t.Fatal(err)
	}
	rec, err := h.s.App.FindRecordById("items", id)
	if err != nil {
		h.t.Fatal(err)
	}
	return rec
}

func jsonBody(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("not JSON (%d): %s", rec.Code, rec.Body)
	}
	return out
}

func (h *harness) call(method, path, token, body string) *httptest.ResponseRecorder {
	h.t.Helper()
	return h.s.Do(testutil.Request{Method: method, URL: path, Token: token, Body: body})
}

// api is call for a request that must answer 200 with JSON.
func (h *harness) api(method, path, token, body string) map[string]any {
	h.t.Helper()
	rec := h.call(method, path, token, body)
	if rec.Code != http.StatusOK {
		h.t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body)
	}
	return jsonBody(h.t, rec)
}

// lock asks for the editor lock on the item.
func (h *harness) lock(item *core.Record, token string) map[string]any {
	h.t.Helper()
	return h.api("POST", "/api/items/"+item.Id+"/office-lock", token, `{}`)
}

// lockID takes the lock and returns its id.
func (h *harness) lockID(item *core.Record, token string) string {
	h.t.Helper()
	id, _ := h.lock(item, token)["lock"].(string)
	if id == "" {
		h.t.Fatal("no lock")
	}
	return id
}

func (h *harness) release(item *core.Record, token, lock string) *httptest.ResponseRecorder {
	h.t.Helper()
	return h.call("POST", "/api/items/"+item.Id+"/office-lock/release", token, `{"lock":"`+lock+`"}`)
}

// save sends the editor's save; chunked sends it without Content-Length.
func (h *harness) save(item *core.Record, token, lock, ifVersion, body string) *httptest.ResponseRecorder {
	h.t.Helper()
	return h.saveRaw(item, token, lock, ifVersion, body, false)
}

func (h *harness) saveRaw(item *core.Record, token, lock, ifVersion, body string, chunked bool) *httptest.ResponseRecorder {
	h.t.Helper()
	q := url.Values{"lock": {lock}}
	if ifVersion != "" {
		q.Set("ifVersion", ifVersion)
	}
	return h.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + item.Id + "/office-save?" + q.Encode(), Token: token, Body: body, ContentType: "application/octet-stream", Chunked: chunked})
}

// currentSHA is the hash of the item's current content.
func (h *harness) currentSHA(item *core.Record) string {
	h.t.Helper()
	var sha string
	if err := h.s.App.DB().NewQuery("SELECT b.sha256 FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:i}").
		Bind(dbx.Params{"i": item.Id}).Row(&sha); err != nil {
		h.t.Fatal(err)
	}
	return sha
}

// currentBytes reads the item's current content from the blob store.
func (h *harness) currentBytes(item *core.Record) string {
	h.t.Helper()
	rc, _, _, err := h.store.Open(h.currentSHA(item))
	if err != nil {
		h.t.Fatal(err)
	}
	defer rc.Close()
	raw, err := io.ReadAll(rc)
	if err != nil {
		h.t.Fatal(err)
	}
	return string(raw)
}

func (h *harness) count(query string, params dbx.Params) int {
	h.t.Helper()
	var n int
	if err := h.s.App.DB().NewQuery(query).Bind(params).Row(&n); err != nil {
		h.t.Fatal(err)
	}
	return n
}

func (h *harness) versions(item *core.Record) int {
	return h.count("SELECT COUNT(*) FROM file_versions WHERE item = {:i}", dbx.Params{"i": item.Id})
}

func (h *harness) reload(item *core.Record) *core.Record {
	h.t.Helper()
	rec, err := h.s.App.FindRecordById("items", item.Id)
	if err != nil {
		h.t.Fatal(err)
	}
	return rec
}

func (h *harness) exec(query string, params dbx.Params) {
	h.t.Helper()
	if _, err := h.s.App.DB().NewQuery(query).Bind(params).Execute(); err != nil {
		h.t.Fatal(err)
	}
}

func basicAuth(user, pass string) string {
	return "Basic " + base64.StdEncoding.EncodeToString([]byte(user+":"+pass))
}
