// @file suite_restore_test.go
// @description The suite restore routes through the wired managed server: plan and apply with nested new folders, same content, " (2)" names, trash rows, refused rows and their plain reasons, content that must be sent first, wrong bytes, idempotence, counters equal to an upload's, quota, a workspace that is gone, standalone, limits and hostile input.
// Used by: make check (go test ./internal/server).
package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/config"
	"drift/internal/suiterestore"
	"drift/internal/testutil"
)

type restoreEnv struct {
	t     *testing.T
	s     *testutil.Server
	ws    *core.Record
	owner *core.Record
	seed  int64 // the items a new workspace starts with
}

func newRestoreEnv(t *testing.T, quota int64) *restoreEnv {
	t.Helper()
	s := newTestServer(t, config.Config{YardURL: suiteYard, SuiteSecret: suiteSecret, DefaultQuotaBytes: quota})
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	e := &restoreEnv{t: t, s: s, owner: owner, ws: testutil.CreateWorkspace(t, s.App, owner, "Team")}
	e.seed = e.one("SELECT COUNT(*) FROM items WHERE workspace = {:w}", dbx.Params{"w": e.ws.Id})
	return e
}

// made counts the items of the workspace beyond the ones it started with.
func (e *restoreEnv) made() int64 {
	return e.one("SELECT COUNT(*) FROM items WHERE workspace = {:w}", dbx.Params{"w": e.ws.Id}) - e.seed
}

func blobOf(data string) string {
	sum := sha256.Sum256([]byte(data))
	h := hex.EncodeToString(sum[:])
	return "blobs/" + h[:2] + "/" + h
}

func jrow(state, kind, path, data string) string {
	b := ""
	if data != "" {
		b = blobOf(data)
	}
	out, _ := json.Marshal(map[string]any{"state": state, "kind": kind, "path": path, "blob": b, "size": len(data), "modified": "2023-07-14T09:30:15Z"})
	return string(out)
}

func live(path, data string) string { return jrow("live", "file", path, data) }

func (e *restoreEnv) call(method, url, body string, headers map[string]string) *httptest.ResponseRecorder {
	return e.s.Do(testutil.Request{Method: method, URL: url, Body: body, Headers: headers})
}

func (e *restoreEnv) post(route, ws string, rows ...string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.call("POST", "/api/suite/restore/"+route, fmt.Sprintf(`{"workspace":%q,"rows":[%s]}`, ws, strings.Join(rows, ",")), pushHeader())
}

func (e *restoreEnv) put(ws, blob, data string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.call("PUT", "/api/suite/restore/blob?workspace="+ws+"&blob="+blob, data, pushHeader())
}

type answer struct {
	Fate, Result, As, Reason string
	Need                     bool
}

func (e *restoreEnv) rows(rec *httptest.ResponseRecorder) []answer {
	e.t.Helper()
	if rec.Code != http.StatusOK {
		e.t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var out struct {
		Rows []struct {
			Fate   string `json:"fate"`
			Result string `json:"result"`
			As     string `json:"as"`
			Need   bool   `json:"need"`
			Reason string `json:"reason"`
		} `json:"rows"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		e.t.Fatal(err)
	}
	var res []answer
	for _, r := range out.Rows {
		res = append(res, answer{r.Fate, r.Result, r.As, r.Reason, r.Need})
	}
	return res
}

// send puts the content of every needed blob, as Yard does after a plan.
func (e *restoreEnv) send(ws string, files map[string]string) {
	e.t.Helper()
	for _, data := range files {
		if rec := e.put(ws, blobOf(data), data); rec.Code != http.StatusOK {
			e.t.Fatalf("PUT: %d %s", rec.Code, rec.Body)
		}
	}
}

func (e *restoreEnv) one(query string, args dbx.Params) int64 {
	e.t.Helper()
	var n int64
	if err := e.s.App.DB().NewQuery(query).Bind(args).Row(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *restoreEnv) storageUsed(ws string) int64 {
	return e.one("SELECT storageUsed FROM workspaces WHERE id = {:id}", dbx.Params{"id": ws})
}

func (e *restoreEnv) pathExists(ws, name, parentName string) (id string, size int64) {
	e.t.Helper()
	q := "SELECT id, size FROM items WHERE workspace = {:w} AND name = {:n} AND deleted = '' AND parent = {:p}"
	parent := ""
	if parentName != "" {
		_ = e.s.App.DB().NewQuery("SELECT id FROM items WHERE workspace = {:w} AND name = {:n} AND type = 'folder'").Bind(dbx.Params{"w": ws, "n": parentName}).Row(&parent)
	}
	var r struct {
		ID   string `db:"id"`
		Size int64  `db:"size"`
	}
	if err := e.s.App.DB().NewQuery(q).Bind(dbx.Params{"w": ws, "n": name, "p": parent}).One(&r); err != nil {
		return "", -1
	}
	return r.ID, r.Size
}

func TestRestorePlanAndApplyMakeNestedFolders(t *testing.T) {
	e := newRestoreEnv(t, 0)
	files := map[string]string{"Docs/Taxes/2024.pdf": "tax bytes", "Docs/Taxes/2023.pdf": "older tax bytes", "top.txt": "top"}
	rows := []string{live("Docs/Taxes/2024.pdf", files["Docs/Taxes/2024.pdf"]), live("Docs/Taxes/2023.pdf", files["Docs/Taxes/2023.pdf"]), live("top.txt", "top")}

	plan := e.rows(e.post("plan", e.ws.Id, rows...))
	for i, a := range plan {
		if a.Fate != "restore" || !a.Need {
			t.Errorf("plan[%d] = %+v, want restore with need", i, a)
		}
	}
	if plan[0].As != "Docs/Taxes/2024.pdf" {
		t.Errorf("as = %q", plan[0].As)
	}
	if n := e.made(); n != 0 {
		t.Fatalf("plan changed the workspace: %d items", n)
	}

	e.send(e.ws.Id, files)
	if plan = e.rows(e.post("plan", e.ws.Id, rows...)); plan[0].Need || plan[0].Fate != "restore" {
		t.Errorf("after the PUT: %+v, want restore without need", plan[0])
	}
	applied := e.rows(e.post("apply", e.ws.Id, rows...))
	for i, a := range applied {
		if a.Result != "restored" || a.As != plan[i].As {
			t.Errorf("apply[%d] = %+v", i, a)
		}
	}
	id, size := e.pathExists(e.ws.Id, "2024.pdf", "Taxes")
	if id == "" || size != int64(len("tax bytes")) {
		t.Fatalf("2024.pdf = %q size %d", id, size)
	}
	// The item is owned by the workspace's owner, has one version and one blob reference, and takes its content type from the name.
	var it struct {
		By   string `db:"createdBy"`
		Ver  int    `db:"v"`
		Mime string `db:"mime"`
	}
	if err := e.s.App.DB().NewQuery("SELECT createdBy, (SELECT COUNT(*) FROM file_versions WHERE item = items.id) AS v, mime FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&it); err != nil {
		t.Fatal(err)
	}
	if it.By != e.owner.Id || it.Ver != 1 || it.Mime != "application/pdf" {
		t.Errorf("item = %+v", it)
	}
	// Folder sizes follow by delta: Docs holds both PDFs.
	if _, docs := e.pathExists(e.ws.Id, "Docs", ""); docs != int64(len("tax bytes")+len("older tax bytes")) {
		t.Errorf("Docs size = %d", docs)
	}
}

func TestRestoreSecondApplyRestoresNothing(t *testing.T) {
	e := newRestoreEnv(t, 0)
	e.send(e.ws.Id, map[string]string{"a": "alpha"})
	row := live("Docs/a.txt", "alpha")
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "restored" {
		t.Fatalf("first = %+v", a)
	}
	used := e.storageUsed(e.ws.Id)
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "same" || a.As != "Docs/a.txt" {
		t.Errorf("second = %+v, want same", a)
	}
	if a := e.rows(e.post("plan", e.ws.Id, row))[0]; a.Fate != "same" || a.Need {
		t.Errorf("plan after = %+v", a)
	}
	if n := e.one("SELECT COUNT(*) FROM items WHERE workspace = {:w} AND type = 'file'", dbx.Params{"w": e.ws.Id}); n != 1 {
		t.Errorf("%d files", n)
	}
	if e.storageUsed(e.ws.Id) != used {
		t.Error("storageUsed changed")
	}
}

func TestRestoreDifferentFileGetsASuffixAndStaysIdempotent(t *testing.T) {
	e := newRestoreEnv(t, 0)
	e.send(e.ws.Id, map[string]string{"old": "the old report", "new": "a newer report"})
	if a := e.rows(e.post("apply", e.ws.Id, live("r.txt", "the old report")))[0]; a.Result != "restored" {
		t.Fatal(a)
	}
	row := live("r.txt", "a newer report")
	if p := e.rows(e.post("plan", e.ws.Id, row))[0]; p.Fate != "restore" || p.As != "r (2).txt" {
		t.Errorf("plan = %+v, want r (2).txt", p)
	}
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "restored" || a.As != "r (2).txt" {
		t.Errorf("apply = %+v", a)
	}
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "same" || a.As != "r (2).txt" {
		t.Errorf("again = %+v, want same as r (2).txt", a)
	}
	if n := e.one("SELECT COUNT(*) FROM items WHERE workspace = {:w} AND type = 'file'", dbx.Params{"w": e.ws.Id}); n != 2 {
		t.Errorf("%d files, want 2", n)
	}
}

func TestRestoreTrashRowBecomesALiveFile(t *testing.T) {
	e := newRestoreEnv(t, 0)
	e.send(e.ws.Id, map[string]string{"t": "from the trash"})
	if a := e.rows(e.post("apply", e.ws.Id, jrow("trash", "file", "Old/gone.txt", "from the trash")))[0]; a.Result != "restored" || a.As != "Old/gone.txt" {
		t.Fatal(a)
	}
	id, _ := e.pathExists(e.ws.Id, "gone.txt", "Old")
	if id == "" {
		t.Error("the file is not live")
	}
}

func TestRestoreRefusesWhatItCannotRestoreWithPlainReasons(t *testing.T) {
	e := newRestoreEnv(t, 0)
	good := strings.Repeat("a", 64)
	cases := []struct{ name, row, reason string }{
		{"native", jrow("live", "native", "Notes.dpage", ""), "Pages, task lists, whiteboards, bases and albums come back only with a restore of all of Drift."},
		{"version", jrow("version", "file", "a.txt", "x"), "Older versions are not restored one by one yet"},
		{"dir", jrow("live", "dir", "Docs", ""), "Folders come back"},
		{"state", jrow("weird", "file", "a.txt", "x"), "state"},
		{"kind", jrow("live", "socket", "a.txt", "x"), "kind"},
		{"empty path", jrow("live", "file", "", "x"), "empty or too long"},
		{"empty part", live("a//b.txt", "x"), "does not allow"},
		{"dot", live("a/./b.txt", "x"), "does not allow"},
		{"dotdot", live("../etc/passwd", "x"), "does not allow"},
		{"dotdot mid", live("a/../b", "x"), "does not allow"},
		{"leading slash", live("/abs.txt", "x"), "does not allow"},
		{"trailing slash", live("a/", "x"), "does not allow"},
		{"backslash", live(`a\b.txt`, "x"), "does not allow"},
		{"nul", live("a\u0000b.txt", "x"), "does not allow"},
		{"control", live("a\tb.txt", "x"), "does not allow"},
		{"padded", live(" a.txt", "x"), "does not allow"},
		{"long name", live(strings.Repeat("x", 256), "x"), "does not allow"},
		{"deep", live(strings.Repeat("d/", 70)+"f", "x"), "deeper"},
		{"blob traversal", `{"state":"live","kind":"file","path":"a","blob":"blobs/../../etc/passwd"}`, "content in a form Drift knows"},
		{"blob uppercase", `{"state":"live","kind":"file","path":"a","blob":"blobs/AA/` + strings.Repeat("A", 64) + `"}`, "content in a form Drift knows"},
		{"blob short", `{"state":"live","kind":"file","path":"a","blob":"blobs/aa/abc"}`, "content in a form Drift knows"},
		{"blob prefix", `{"state":"live","kind":"file","path":"a","blob":"blobs/bb/` + good + `"}`, "content in a form Drift knows"},
		{"blob suffix", `{"state":"live","kind":"file","path":"a","blob":"blobs/aa/` + good + `/x"}`, "content in a form Drift knows"},
		{"blob empty", `{"state":"live","kind":"file","path":"a","blob":""}`, "content in a form Drift knows"},
	}
	for _, route := range []string{"plan", "apply"} {
		for _, c := range cases {
			a := e.rows(e.post(route, e.ws.Id, c.row))[0]
			if a.Fate != "refused" && a.Result != "refused" || !strings.Contains(a.Reason, c.reason) {
				t.Errorf("%s %s = %+v, want refused with %q", route, c.name, a, c.reason)
			}
		}
	}
	if n := e.made(); n != 0 {
		t.Errorf("%d items made from refused rows", n)
	}
}

func TestRestoreSayWhatIsInTheWay(t *testing.T) {
	e := newRestoreEnv(t, 0)
	testutil.CreateItem(t, e.s.App, e.ws, "", "Docs", "file")
	e.send(e.ws.Id, map[string]string{"a": "x"})
	a := e.rows(e.post("apply", e.ws.Id, live("Docs/a.txt", "x")))[0]
	if a.Result != "refused" || !strings.Contains(a.Reason, "where the folder") {
		t.Errorf("file in the way: %+v", a)
	}
	if n := e.made(); n != 1 {
		t.Errorf("%d items", n)
	}
}

func TestRestoreAnApplyWithoutTheContentIsRefusedUntilItIsSent(t *testing.T) {
	e := newRestoreEnv(t, 0)
	row := live("Docs/a.txt", "not sent yet")
	if p := e.rows(e.post("plan", e.ws.Id, row))[0]; !p.Need || p.Fate != "restore" {
		t.Fatalf("plan = %+v", p)
	}
	a := e.rows(e.post("apply", e.ws.Id, row))[0]
	if a.Result != "refused" || a.Reason != "The file's content was not sent." {
		t.Fatalf("apply = %+v", a)
	}
	if n := e.made(); n != 0 {
		t.Errorf("%d items (not even a folder is made)", n)
	}
	e.send(e.ws.Id, map[string]string{"a": "not sent yet"})
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "restored" {
		t.Errorf("after the PUT: %+v", a)
	}
}

func blobOnDisk(e *restoreEnv, data string) bool {
	sum := sha256.Sum256([]byte(data))
	h := hex.EncodeToString(sum[:])
	_, err := os.Stat(filepath.Join(e.s.App.DataDir(), "storage", "blobs", h[:2], h))
	return err == nil
}

func TestRestoreBlobWithWrongBytesIs422AndKeepsNothing(t *testing.T) {
	e := newRestoreEnv(t, 0)
	rec := e.put(e.ws.Id, blobOf("what the index says"), "something else")
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("PUT = %d %s", rec.Code, rec.Body)
	}
	if blobOnDisk(e, "something else") || blobOnDisk(e, "what the index says") {
		t.Error("bytes were kept")
	}
	if n := e.one("SELECT COUNT(*) FROM blobs", nil); n != 0 {
		t.Errorf("%d blob rows", n)
	}
	if e.storageUsed(e.ws.Id) != 0 {
		t.Error("storageUsed grew")
	}
	if left, _ := filepath.Glob(filepath.Join(e.s.App.DataDir(), "tmp", "ingest-*")); len(left) != 0 {
		t.Errorf("staging files left: %v", left)
	}
}

func TestRestoreBlobAlreadyHeldAnswersOkWithoutStoringTwice(t *testing.T) {
	e := newRestoreEnv(t, 0)
	if rec := e.put(e.ws.Id, blobOf("held"), "held"); rec.Code != http.StatusOK {
		t.Fatal(rec.Body)
	}
	used := e.storageUsed(e.ws.Id)
	if rec := e.put(e.ws.Id, blobOf("held"), "held"); rec.Code != http.StatusOK {
		t.Fatalf("second PUT = %d %s", rec.Code, rec.Body)
	}
	if e.storageUsed(e.ws.Id) != used || e.one("SELECT COUNT(*) FROM blobs", nil) != 1 {
		t.Error("stored twice")
	}
	// Chunked (no Content-Length) works the same.
	rec := e.s.Do(testutil.Request{Method: "PUT", URL: "/api/suite/restore/blob?workspace=" + e.ws.Id + "&blob=" + blobOf("chunked"), Body: "chunked", Headers: pushHeader(), Chunked: true})
	if rec.Code != http.StatusOK {
		t.Errorf("chunked PUT = %d %s", rec.Code, rec.Body)
	}
}

func TestRestoreRestoresFromBytesAnotherWorkspaceHolds(t *testing.T) {
	e := newRestoreEnv(t, 0)
	other := testutil.CreateWorkspace(t, e.s.App, e.owner, "Other")
	e.send(other.Id, map[string]string{"s": "shared bytes"})
	row := live("s.txt", "shared bytes")
	// Presence is per workspace: another workspace's copy does not let a row attach it by hash, and an apply
	// without the bytes is refused. Sending them proves the sender has them; the store still keeps one copy.
	if p := e.rows(e.post("plan", e.ws.Id, row))[0]; !p.Need {
		t.Errorf("plan = %+v: the workspace does not hold the bytes, they must be sent", p)
	}
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "refused" {
		t.Fatalf("apply without the bytes = %+v", a)
	}
	e.send(e.ws.Id, map[string]string{"s": "shared bytes"})
	if n := e.one("SELECT COUNT(*) FROM blobs WHERE sha256 = {:s}", dbx.Params{"s": blobOf("shared bytes")[9:]}); n != 2 {
		t.Errorf("%d blob rows, want one per workspace", n)
	}
	if p := e.rows(e.post("plan", e.ws.Id, row))[0]; p.Need {
		t.Errorf("plan after the send = %+v", p)
	}
	if a := e.rows(e.post("apply", e.ws.Id, row))[0]; a.Result != "restored" {
		t.Fatalf("apply = %+v", a)
	}
	if e.storageUsed(e.ws.Id) != int64(len("shared bytes")) {
		t.Errorf("storageUsed = %d", e.storageUsed(e.ws.Id))
	}
}

func uploadBatch(e *restoreEnv, token, ws, parent, name, data string) {
	e.t.Helper()
	body := "--b\r\nContent-Disposition: form-data; name=\"workspace\"\r\n\r\n" + ws +
		"\r\n--b\r\nContent-Disposition: form-data; name=\"parent\"\r\n\r\n" + parent +
		"\r\n--b\r\nContent-Disposition: form-data; name=\"files\"; filename=\"" + name + "\"\r\nContent-Type: application/octet-stream\r\n\r\n" +
		data + "\r\n--b--\r\n"
	rec := e.s.Do(testutil.Request{Method: "POST", URL: "/api/uploads/batch", Token: token, Body: body, ContentType: "multipart/form-data; boundary=b"})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"created"`) {
		e.t.Fatalf("batch = %d %s", rec.Code, rec.Body)
	}
}

func TestRestoreCountersEqualWhatAnUploadGives(t *testing.T) {
	e := newRestoreEnv(t, 0)
	up := testutil.CreateWorkspace(t, e.s.App, e.owner, "Uploaded")
	folder := testutil.CreateItem(t, e.s.App, up, "", "Docs", "folder")
	token := testutil.Token(t, e.owner)
	files := map[string]string{"a.pdf": "first file bytes", "b.txt": "second", "c.png": "\x89PNG\r\n\x1a\nthird"}
	var rows []string
	for name, data := range files {
		uploadBatch(e, token, up.Id, folder.Id, name, data)
		rows = append(rows, live("Docs/"+name, data))
	}
	e.send(e.ws.Id, files)
	for _, a := range e.rows(e.post("apply", e.ws.Id, rows...)) {
		if a.Result != "restored" {
			t.Fatalf("%+v", a)
		}
	}
	type counters struct {
		Used, Folder, Files, Versions, Refs int64
	}
	read := func(ws string) counters {
		q := func(sql string) int64 { return e.one(sql, dbx.Params{"w": ws}) }
		return counters{
			q("SELECT storageUsed FROM workspaces WHERE id = {:w}"),
			q("SELECT size FROM items WHERE workspace = {:w} AND name = 'Docs'"),
			q("SELECT COUNT(*) FROM items WHERE workspace = {:w} AND type = 'file'"),
			q("SELECT COUNT(*) FROM file_versions v JOIN items i ON i.id = v.item WHERE i.workspace = {:w}"),
			q("SELECT COALESCE(SUM(refCount), 0) FROM blobs WHERE workspace = {:w}"),
		}
	}
	if got, want := read(e.ws.Id), read(up.Id); got != want {
		t.Errorf("restored %+v, uploaded %+v", got, want)
	}
	if got := read(e.ws.Id); got.Used == 0 || got.Folder == 0 || got.Refs != 3 {
		t.Errorf("counters look empty: %+v", got)
	}
}

func TestRestoreModifiedBecomesThePhotosTakenDate(t *testing.T) {
	e := newRestoreEnv(t, 0)
	png := "\x89PNG\r\n\x1a\nnot a real picture"
	e.send(e.ws.Id, map[string]string{"p": png})
	if a := e.rows(e.post("apply", e.ws.Id, live("Photos/p.png", png)))[0]; a.Result != "restored" {
		t.Fatal(a)
	}
	var taken string
	if err := e.s.App.DB().NewQuery("SELECT takenAt FROM items WHERE workspace = {:w} AND name = 'p.png'").Bind(dbx.Params{"w": e.ws.Id}).Row(&taken); err != nil {
		t.Fatal(err)
	}
	if taken != "2023-07-14 09:30:15.000Z" {
		t.Errorf("takenAt = %q", taken)
	}
}

func TestRestoreQuota(t *testing.T) {
	e := newRestoreEnv(t, 40)
	// A known length that does not fit is refused up front, with the upload's status and message.
	rec := e.put(e.ws.Id, blobOf(strings.Repeat("x", 50)), strings.Repeat("x", 50))
	if rec.Code != http.StatusRequestEntityTooLarge || !strings.Contains(rec.Body.String(), "Not enough storage") {
		t.Fatalf("PUT = %d %s", rec.Code, rec.Body)
	}
	// An unknown length is stopped while it is read.
	rec = e.s.Do(testutil.Request{Method: "PUT", URL: "/api/suite/restore/blob?workspace=" + e.ws.Id + "&blob=" + blobOf(strings.Repeat("y", 50)), Body: strings.Repeat("y", 50), Headers: pushHeader(), Chunked: true})
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("chunked PUT = %d %s", rec.Code, rec.Body)
	}
	if blobOnDisk(e, strings.Repeat("y", 50)) || e.storageUsed(e.ws.Id) != 0 {
		t.Error("an over-quota blob was kept")
	}
	// Bytes that fit are fine; bytes that do not are refused at the PUT even when another workspace holds them.
	other := testutil.CreateWorkspace(t, e.s.App, e.owner, "Other")
	big := strings.Repeat("z", 30)
	e.send(other.Id, map[string]string{"z": big})
	e.send(e.ws.Id, map[string]string{"w": strings.Repeat("w", 30)})
	if rec := e.put(e.ws.Id, blobOf(big), big); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("PUT over the quota = %d", rec.Code)
	}
	rows := e.rows(e.post("apply", e.ws.Id, live("w.txt", strings.Repeat("w", 30)), live("z.txt", big)))
	if rows[0].Result != "restored" || rows[1].Result != "refused" {
		t.Errorf("rows = %+v", rows)
	}
}

func TestRestoreWorkspaceGoneIs404WithAPlainMessage(t *testing.T) {
	e := newRestoreEnv(t, 0)
	for _, rec := range []*httptest.ResponseRecorder{
		e.post("plan", "nosuchworkspace", live("a", "x")),
		e.post("apply", "nosuchworkspace", live("a", "x")),
		e.put("nosuchworkspace", blobOf("x"), "x"),
	} {
		if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "This workspace is no longer in Drift. Copy the files to a folder instead.") {
			t.Errorf("%d %s", rec.Code, rec.Body)
		}
	}
	// A hostile id is a bound parameter: it finds nothing.
	if rec := e.post("plan", "x' OR '1'='1", live("a", "x")); rec.Code != http.StatusNotFound {
		t.Errorf("hostile id = %d", rec.Code)
	}
}

func TestRestoreLimitsAndBodies(t *testing.T) {
	e := newRestoreEnv(t, 0)
	many := make([]string, 1001)
	for i := range many {
		many[i] = jrow("live", "dir", "d", "")
	}
	for _, route := range []string{"plan", "apply"} {
		if rec := e.post(route, e.ws.Id, many...); rec.Code != http.StatusBadRequest {
			t.Errorf("%s with 1001 rows = %d", route, rec.Code)
		}
		if rec := e.post(route, e.ws.Id, many[:1000]...); rec.Code != http.StatusOK {
			t.Errorf("%s with 1000 rows = %d", route, rec.Code)
		}
		for _, body := range []string{``, `not json`, `{"workspace":"x"}`, `{"rows":[]}`, `{"workspace":"x","rows":"no"}`, `{"workspace":"` + e.ws.Id + `","rows":[{"state":5}]}`, `{"workspace":"` + strings.Repeat("a", 2<<20) + `","rows":[]}`} {
			if rec := e.call("POST", "/api/suite/restore/"+route, body, pushHeader()); rec.Code != http.StatusBadRequest {
				t.Errorf("%s with %.30q = %d", route, body, rec.Code)
			}
		}
	}
	for _, q := range []string{"", "?workspace=" + e.ws.Id, "?blob=" + blobOf("x"), "?workspace=" + e.ws.Id + "&blob=blobs/../x", "?workspace=" + e.ws.Id + "&blob=" + strings.Repeat("a", 64), "?workspace=" + e.ws.Id + "&blob=blobs/bb/" + strings.Repeat("a", 64)} {
		if rec := e.call("PUT", "/api/suite/restore/blob"+q, "x", pushHeader()); rec.Code != http.StatusBadRequest {
			t.Errorf("PUT %q = %d", q, rec.Code)
		}
	}
	if n := e.one("SELECT COUNT(*) FROM blobs", nil); n != 0 {
		t.Errorf("%d blobs from hostile PUTs", n)
	}
}

func TestRestoreNeedsThePushKey(t *testing.T) {
	e := newRestoreEnv(t, 0)
	good := suiteKeys().Push
	user := testutil.Token(t, e.owner)
	headers := []string{"", "Suite " + strings.Repeat("a", 64), "Suite " + hex.EncodeToString(suiteKeys().Signin), "Bearer " + good, user, "Suite " + user}
	for _, h := range headers {
		for _, c := range []struct{ method, url string }{{"POST", "/api/suite/restore/plan"}, {"POST", "/api/suite/restore/apply"}, {"PUT", "/api/suite/restore/blob?workspace=" + e.ws.Id + "&blob=" + blobOf("x")}} {
			rec := e.s.Do(testutil.Request{Method: c.method, URL: c.url, Body: `{"workspace":"` + e.ws.Id + `","rows":[]}`, Headers: map[string]string{"Authorization": h}})
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("%s %s with %.25q = %d, want 401 (the same as the other push routes)", c.method, c.url, h, rec.Code)
			}
		}
	}
	if n := e.one("SELECT COUNT(*) FROM blobs", nil); n != 0 {
		t.Errorf("%d blobs stored without the key", n)
	}
}

func TestRestoreIsAbsentStandalone(t *testing.T) {
	s := newTestServer(t, config.Config{})
	for _, c := range []struct{ method, url string }{{"POST", "/api/suite/restore/plan"}, {"POST", "/api/suite/restore/apply"}, {"PUT", "/api/suite/restore/blob?workspace=x&blob=y"}} {
		rec := s.Do(testutil.Request{Method: c.method, URL: c.url, Body: `{}`, Headers: pushHeader()})
		if rec.Code != http.StatusNotFound {
			t.Errorf("standalone %s %s = %d, want 404", c.method, c.url, rec.Code)
		}
	}
}

func TestSuiteInfoAnnouncesRestore(t *testing.T) {
	e := newRestoreEnv(t, 0)
	if got := decode(t, e.s.Get("/api/suite/info", ""))["restore"]; got != float64(1) {
		t.Errorf("restore = %v, want 1", got)
	}
}

func TestRestoreOccupantQueryUsesTheNameIndex(t *testing.T) {
	e := newRestoreEnv(t, 0)
	e.send(e.ws.Id, map[string]string{"a": "x"})
	e.post("apply", e.ws.Id, live("a.txt", "x"))
	plan := testutil.ExplainPlan(t, e.s.App, suiterestore.OccupantQuery, dbx.Params{"ws": e.ws.Id, "parent": "", "key": "a.txt"})
	if !strings.Contains(plan, "idx_items_namekey") || strings.Contains(plan, "SCAN items") {
		t.Errorf("plan:\n%s", plan)
	}
}

// PocketBase's default body limit (32 MB) must not apply to a blob: a restore of a big file failed with a 500 against a real Drift.
func TestRestoreBlobOverPocketBasesDefaultBodyLimitIsKept(t *testing.T) {
	e := newRestoreEnv(t, 0)
	big := strings.Repeat("0123456789abcdef", 3<<20) // 48 MB
	for _, chunked := range []bool{false, true} {
		rec := e.s.Do(testutil.Request{Method: "PUT", URL: "/api/suite/restore/blob?workspace=" + e.ws.Id + "&blob=" + blobOf(big), Body: big, Headers: pushHeader(), Chunked: chunked})
		if rec.Code != http.StatusOK {
			t.Fatalf("PUT of %d MB (chunked %v) = %d %s", len(big)>>20, chunked, rec.Code, rec.Body)
		}
	}
	if !blobOnDisk(e, big) || e.storageUsed(e.ws.Id) != int64(len(big)) {
		t.Errorf("blob on disk %v, storageUsed %d", blobOnDisk(e, big), e.storageUsed(e.ws.Id))
	}
}

func TestRestoreBlobIsCappedByFreeDiskSpace(t *testing.T) {
	e := newRestoreEnv(t, 0)
	old := suiterestore.FreeSpace
	suiterestore.FreeSpace = func(core.App) (int64, bool) { return 256<<20 + 10, true } // cap: 10 bytes after the margin
	t.Cleanup(func() { suiterestore.FreeSpace = old })
	small, big := "0123456789", "0123456789abc"
	if rec := e.put(e.ws.Id, blobOf(small), small); rec.Code != http.StatusOK {
		t.Fatalf("a blob within the cap = %d %s", rec.Code, rec.Body)
	}
	// Refused early on Content-Length, and while reading when the length is not known.
	if rec := e.put(e.ws.Id, blobOf(big), big); rec.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("over the cap = %d, want 413", rec.Code)
	}
	rec := e.s.Do(testutil.Request{Method: "PUT", URL: "/api/suite/restore/blob?workspace=" + e.ws.Id + "&blob=" + blobOf(big), Body: big, Headers: pushHeader(), Chunked: true})
	if rec.Code != http.StatusRequestEntityTooLarge || blobOnDisk(e, big) {
		t.Errorf("chunked over the cap = %d (on disk %v), want 413 and nothing kept", rec.Code, blobOnDisk(e, big))
	}
}
