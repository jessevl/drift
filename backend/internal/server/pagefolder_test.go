// @file pagefolder_test.go
// @description End-to-end tests of the page folder (.dpages) package through the full server: download, zip and workspace export produce one package; uploads (batch and tus) recreate the tree, with shared assets, kept ids, conflict modes and the name rule.
package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/config"
	"drift/internal/export"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/types/pkg"
	"drift/internal/uploads"
)

// dpagesWorld is a workspace with a two-level page folder:
//
//	Budget (index Budget.dpage, image A)
//	  Q1.dpage            images A and B
//	  Q2 (index Q2.dpage)
//	    Week 1.dpage      image B
type dpagesWorld struct {
	t       *testing.T
	s       *testutil.Server
	user    *core.Record
	ws      *core.Record
	token   string
	shaA    string
	shaB    string
	folder  string // the Budget page folder
	index   string
	q1      string
	q2      string
	q2Index string
	week    string
}

func imageDoc(shas ...string) string {
	blocks := map[string]any{}
	for i, sha := range shas {
		blocks[fmt.Sprintf("b%d", i)] = map[string]any{
			"type":  "Image",
			"value": []any{map[string]any{"props": map[string]any{"src": "asset:" + sha}, "children": []any{map[string]any{"text": ""}}}},
			"meta":  map[string]any{"order": i},
		}
	}
	raw, _ := json.Marshal(blocks)
	return string(raw)
}

func newDpagesWorld(t *testing.T) *dpagesWorld {
	t.Helper()
	s := newTestServer(t, config.Config{})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	w := &dpagesWorld{t: t, s: s, user: user, ws: testutil.CreateWorkspace(t, s.App, user, "Team"), token: testutil.Token(t, user)}

	store := blobs.NewStore(s.App)
	ingest := func(data string) string {
		b, err := store.Ingest(context.Background(), w.ws.Id, strings.NewReader(data), "image/png")
		if err != nil {
			t.Fatal(err)
		}
		return b.SHA256
	}
	w.shaA, w.shaB = ingest("image A bytes"), ingest("image B bytes, a little longer")

	w.index = w.page("", "Budget.dpage", imageDoc(w.shaA))
	folder, _, err := items.Promote(s.App, user.Id, w.index, items.ConflictError)
	if err != nil {
		t.Fatal(err)
	}
	w.folder = folder.ID
	w.q1 = w.page(w.folder, "Q1.dpage", imageDoc(w.shaA, w.shaB))
	w.q2Index = w.page(w.folder, "Q2.dpage", `{"t":{"type":"Paragraph","value":[{"text":"quarter two"}],"meta":{"order":0}}}`)
	q2, _, err := items.Promote(s.App, user.Id, w.q2Index, items.ConflictError)
	if err != nil {
		t.Fatal(err)
	}
	w.q2 = q2.ID
	w.week = w.page(w.q2, "Week 1.dpage", imageDoc(w.shaB))
	return w
}

func (w *dpagesWorld) page(parent, name, doc string) string {
	w.t.Helper()
	rec := testutil.CreateItem(w.t, w.s.App, w.ws, parent, name, types.TypePage)
	rec.Set("doc", doc)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatal(err)
	}
	return rec.Id
}

func (w *dpagesWorld) download(id string) *httptest.ResponseRecorder {
	return w.s.Get("/api/items/"+id+"/download", w.token)
}

func (w *dpagesWorld) zip(ids ...string) *httptest.ResponseRecorder {
	body, _ := json.Marshal(map[string]any{"ids": ids})
	return w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/download/zip", Token: w.token, Body: string(body)})
}

func (w *dpagesWorld) batch(parent, conflict, name string, data []byte) uploads.Result {
	w.t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("workspace", w.ws.Id)
	_ = mw.WriteField("parent", parent)
	_ = mw.WriteField("conflict", conflict)
	part, _ := mw.CreateFormFile("files", name)
	_, _ = part.Write(data)
	_ = mw.Close()
	rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: w.token, Body: buf.String(), ContentType: mw.FormDataContentType()})
	if rec.Code != http.StatusOK {
		w.t.Fatalf("batch = %d %s", rec.Code, rec.Body)
	}
	var out struct {
		Results []uploads.Result `json:"results"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Results) != 1 {
		w.t.Fatalf("results: %v %s", err, rec.Body)
	}
	return out.Results[0]
}

func (w *dpagesWorld) tus(parent, conflict, name string, data []byte) *httptest.ResponseRecorder {
	w.t.Helper()
	enc := func(v string) string { return base64.StdEncoding.EncodeToString([]byte(v)) }
	meta := "workspace " + enc(w.ws.Id) + ",parent " + enc(parent) + ",name " + enc(name) + ",conflict " + enc(conflict)
	hdr := map[string]string{"Tus-Resumable": "1.0.0"}
	create := w.s.Do(testutil.Request{Method: http.MethodPost, URL: uploads.BasePath, Token: w.token, ContentType: "application/offset+octet-stream",
		Headers: map[string]string{"Tus-Resumable": "1.0.0", "Upload-Length": strconv.Itoa(len(data)), "Upload-Metadata": meta}})
	if create.Code != http.StatusCreated {
		w.t.Fatalf("tus create = %d %s", create.Code, create.Body)
	}
	hdr["Upload-Offset"] = "0"
	return w.s.Do(testutil.Request{Method: http.MethodPatch, URL: create.Header().Get("Location"), Token: w.token, Body: string(data),
		ContentType: "application/offset+octet-stream", Headers: hdr})
}

func (w *dpagesWorld) folderNamed(parent, name string) string {
	w.t.Helper()
	var id string
	if err := w.s.App.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND parent = {:p} AND name = {:n} AND deleted = ''").
		Bind(dbx.Params{"ws": w.ws.Id, "p": parent, "n": name}).Row(&id); err != nil {
		w.t.Fatalf("find %q: %v", name, err)
	}
	return id
}

// dump lists the tree below a folder as "indent name type doc" lines, without ids, so two trees can be compared.
func (w *dpagesWorld) dump(parent string, depth int) []string {
	w.t.Helper()
	var rows []struct {
		ID    string `db:"id"`
		Name  string `db:"name"`
		Type  string `db:"type"`
		Index string `db:"index"`
		Doc   string `db:"doc"`
	}
	if err := w.s.App.DB().NewQuery("SELECT id, name, type, `index`, COALESCE(doc, '') AS doc FROM items WHERE workspace = {:ws} AND parent = {:p} AND deleted = '' ORDER BY name").
		Bind(dbx.Params{"ws": w.ws.Id, "p": parent}).All(&rows); err != nil {
		w.t.Fatal(err)
	}
	var out []string
	for _, r := range rows {
		line := strings.Repeat("  ", depth) + r.Name + " " + r.Type
		if r.Type == types.TypeFolder {
			line += " pagefolder=" + strconv.FormatBool(r.Index != "")
		} else {
			line += " " + r.Doc
		}
		out = append(out, line)
		if r.Type == types.TypeFolder {
			out = append(out, w.dump(r.ID, depth+1)...)
		}
	}
	return out
}

func (w *dpagesWorld) ids(parent string) []string {
	var ids []string
	if err := w.s.App.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND deleted = '' AND (id = {:p} OR path LIKE '%/' || {:p} || '/%') ORDER BY id").
		Bind(dbx.Params{"ws": w.ws.Id, "p": parent}).Column(&ids); err != nil {
		w.t.Fatal(err)
	}
	return ids
}

func (w *dpagesWorld) refCount(sha string) (refCount, references int) {
	w.t.Helper()
	if err := w.s.App.DB().NewQuery("SELECT refCount FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": sha}).Row(&refCount); err != nil {
		w.t.Fatal(err)
	}
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_assets a JOIN blobs b ON b.id = a.blob JOIN items i ON i.id = a.item WHERE b.sha256 = {:s} AND i.deleted = ''").
		Bind(dbx.Params{"s": sha}).Row(&references); err != nil {
		w.t.Fatal(err)
	}
	return refCount, references
}

func zipEntries(t *testing.T, data []byte) map[string][]byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	out := map[string][]byte{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		buf.ReadFrom(rc)
		rc.Close()
		out[f.Name] = buf.Bytes()
	}
	return out
}

func sortedKeys(m map[string][]byte) []string {
	var keys []string
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func TestPageFolderDownloadsAsOnePackageWithItsExactSize(t *testing.T) {
	w := newDpagesWorld(t)
	rec := w.download(w.folder)
	if rec.Code != http.StatusOK {
		t.Fatalf("download = %d %s", rec.Code, rec.Body)
	}
	if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, "Budget"+types.PageFolderExtension()) {
		t.Errorf("Content-Disposition = %q, want Budget.dpages", cd)
	}
	body := rec.Body.Bytes()

	// The length promised up front is the length sent, and it is what pkg.Size computes from metadata alone.
	doc, err := export.PageFolderDocumentOf(w.s.App.DB(), blobs.NewStore(w.s.App), w.folder)
	if err != nil {
		t.Fatal(err)
	}
	size, err := pkg.Size(doc)
	if err != nil {
		t.Fatal(err)
	}
	if got := rec.Header().Get("Content-Length"); got != strconv.Itoa(len(body)) || int64(len(body)) != size {
		t.Errorf("Content-Length %s, body %d bytes, computed size %d", got, len(body), size)
	}

	entries := zipEntries(t, body)
	var names []string
	for name := range entries {
		if !strings.HasPrefix(name, "assets/") {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	want := []string{
		"doc.json", "manifest.json",
		"pages/1-q1/doc.json", "pages/1-q1/manifest.json",
		"pages/2-q2/doc.json", "pages/2-q2/manifest.json",
		"pages/2-q2/pages/1-week-1/doc.json", "pages/2-q2/pages/1-week-1/manifest.json",
	}
	if strings.Join(names, " ") != strings.Join(want, " ") {
		t.Errorf("entries = %v\nwant      %v", names, want)
	}
	assets := 0
	for name := range entries {
		if strings.HasPrefix(name, "assets/") {
			assets++
		}
	}
	if assets != 2 {
		t.Errorf("%d assets, want the 2 distinct images once", assets)
	}

	var mf struct{ ID, Folder, Name string }
	if err := json.Unmarshal(entries["pages/2-q2/manifest.json"], &mf); err != nil || mf.ID != w.q2Index || mf.Folder != w.q2 || mf.Name != "Q2" {
		t.Errorf("Q2 manifest = %+v (%v), want its page id, folder id and name", mf, err)
	}

	// An unchanged tree answers If-None-Match; a changed subpage changes the ETag.
	etag := rec.Header().Get("ETag")
	if again := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/items/" + w.folder + "/download", Token: w.token, Headers: map[string]string{"If-None-Match": etag}}); again.Code != http.StatusNotModified {
		t.Errorf("If-None-Match = %d, want 304", again.Code)
	}
	deep, _ := w.s.App.FindRecordById("items", w.week)
	deep.Set("doc", imageDoc(w.shaA))
	if err := w.s.App.Save(deep); err != nil {
		t.Fatal(err)
	}
	if changed := w.download(w.folder).Header().Get("ETag"); changed == etag {
		t.Errorf("ETag did not change after a subpage changed: %s", changed)
	}
}

func TestPageFolderZipHoldsOneDpagesFileNotADirectory(t *testing.T) {
	w := newDpagesWorld(t)
	ext := types.PageFolderExtension()

	// Selected on its own.
	rec := w.zip(w.folder)
	if rec.Code != http.StatusOK {
		t.Fatalf("zip = %d %s", rec.Code, rec.Body)
	}
	entries := zipEntries(t, rec.Body.Bytes())
	if got := sortedKeys(entries); len(got) != 1 || got[0] != "Budget"+ext {
		t.Fatalf("zip entries = %v, want only Budget.dpages", got)
	}
	// ... and the file in it is the package.
	p, err := pkg.ReadTree(bytes.NewReader(entries["Budget"+ext]), int64(len(entries["Budget"+ext])))
	if err != nil || p.Tree == nil || len(p.Tree.Children) != 2 || len(p.Tree.Children[1].Children) != 1 {
		t.Fatalf("package in the zip: %+v, %v", p, err)
	}

	// Met while walking a plain folder, and next to a plain page of the same listing.
	outer := testutil.CreateItem(t, w.s.App, w.ws, "", "Archive", types.TypeFolder)
	if _, err := items.Move(w.s.App, w.user.Id, []string{w.folder}, outer.Id, items.ConflictError); err != nil {
		t.Fatal(err)
	}
	rec = w.zip(outer.Id)
	if rec.Code != http.StatusOK {
		t.Fatalf("zip = %d %s", rec.Code, rec.Body)
	}
	got := sortedKeys(zipEntries(t, rec.Body.Bytes()))
	if strings.Join(got, "|") != "Archive/|Archive/Budget"+ext {
		t.Errorf("zip of a folder holding a page folder = %v, want the folder and one Budget.dpages", got)
	}

	// Selecting a subpage alone still gives that page.
	rec = w.zip(w.q1)
	if got := sortedKeys(zipEntries(t, rec.Body.Bytes())); len(got) != 1 || got[0] != "Q1.dpage" {
		t.Errorf("zip of a subpage = %v", got)
	}
}

func TestWorkspaceExportHoldsOneDpagesFile(t *testing.T) {
	w := newDpagesWorld(t)
	testutil.CreateItem(t, w.s.App, w.ws, "", "Notes.dpage", types.TypePage)
	rec := w.s.Get("/api/workspaces/"+w.ws.Id+"/export", w.token)
	if rec.Code != http.StatusOK {
		t.Fatalf("export = %d", rec.Code)
	}
	got := zipEntries(t, rec.Body.Bytes())
	for _, name := range []string{"Budget" + types.PageFolderExtension(), "Notes.dpage"} {
		if _, ok := got[name]; !ok {
			t.Errorf("export has no %s: %v", name, sortedKeys(got))
		}
	}
	for name := range got {
		if strings.HasPrefix(name, "Budget/") || strings.Contains(name, "Q1") || strings.Contains(name, "Q2") || strings.Contains(name, "Week") {
			t.Errorf("export lists %q: a page folder is one file, subpages are inside it", name)
		}
	}
}

func TestSingleDownloadOfAPlainFolderStaysRefused(t *testing.T) {
	w := newDpagesWorld(t)
	plain := testutil.CreateItem(t, w.s.App, w.ws, "", "Plain", types.TypeFolder)
	if rec := w.download(plain.Id); rec.Code != http.StatusBadRequest {
		t.Errorf("download of a plain folder = %d, want 400", rec.Code)
	}
}

func assertSameTree(t *testing.T, w *dpagesWorld, a, b string) {
	t.Helper()
	same := func(lines []string) []string { // a suffixed copy is Budget (2) with the index Budget (2).dpage
		for i := range lines {
			lines[i] = strings.ReplaceAll(lines[i], "Budget (2)", "Budget")
		}
		return lines
	}
	left := same(w.dump(a, 0))
	right := same(w.dump(b, 0))
	if len(left) == 0 || strings.Join(left, "\n") != strings.Join(right, "\n") {
		t.Errorf("trees differ:\n%s\n---\n%s", strings.Join(left, "\n"), strings.Join(right, "\n"))
	}
}

func TestPageFolderRoundTripThroughDownloadAndUpload(t *testing.T) {
	w := newDpagesWorld(t)
	ext := types.PageFolderExtension()
	pkgBytes := w.download(w.folder).Body.Bytes()
	target := testutil.CreateItem(t, w.s.App, w.ws, "", "Target", types.TypeFolder)

	res := w.batch(target.Id, "suffix", "Budget"+ext, pkgBytes)
	if res.Status != uploads.Created || res.Name != "Budget"+ext || res.Type != types.TypeFolder || res.Item == "" {
		t.Fatalf("upload result = %+v", res)
	}
	copyID := res.Item

	// Same tree, same documents, below a page folder of the same shape.
	assertSameTree(t, w, w.folder, copyID)
	var index string
	if err := w.s.App.DB().NewQuery("SELECT `index` FROM items WHERE id = {:id}").Bind(dbx.Params{"id": copyID}).Row(&index); err != nil || index == "" {
		t.Fatalf("the copy is not a page folder: %q %v", index, err)
	}
	var indexName, indexParent string
	if err := w.s.App.DB().NewQuery("SELECT name, parent FROM items WHERE id = {:id}").Bind(dbx.Params{"id": index}).Row(&indexName, &indexParent); err != nil ||
		indexName != "Budget.dpage" || indexParent != copyID {
		t.Errorf("index page = %q in %q (%v), want Budget.dpage inside the folder", indexName, indexParent, err)
	}

	// The shared assets were stored once, and every referencing page holds one reference: A in 2 pages, B in 2 pages,
	// in each of the two trees.
	for _, sha := range []string{w.shaA, w.shaB} {
		if refs, rows := w.refCount(sha); refs != rows || refs != 4 {
			t.Errorf("asset %s: refCount %d, %d referencing pages; want 4 and 4", sha[:8], refs, rows)
		}
	}
	var blobsStored int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE sha256 IN ({:a}, {:b})").Bind(dbx.Params{"a": w.shaA, "b": w.shaB}).Row(&blobsStored)
	if blobsStored != 2 {
		t.Errorf("%d blobs for 2 images", blobsStored)
	}
	if bad, err := items.CheckCounters(w.s.App, w.ws.Id); err != nil || len(bad) != 0 {
		t.Errorf("counters after the upload: %v %v", bad, err)
	}

	// The package of the copy is the package of the original (same layout, same size).
	again := w.download(copyID).Body.Bytes()
	if len(again) != len(pkgBytes) {
		t.Errorf("package of the copy is %d bytes, the original %d", len(again), len(pkgBytes))
	}

	// Same name again: the conflict modes.
	if r := w.batch(target.Id, "skip", "Budget"+ext, pkgBytes); r.Status != uploads.Skipped {
		t.Errorf("skip: %+v", r)
	}
	if r := w.batch(target.Id, "ask", "Budget"+ext, pkgBytes); r.Status != uploads.Failed || r.Code != http.StatusConflict {
		t.Errorf("ask: %+v", r)
	}
	second := w.batch(target.Id, "suffix", "Budget"+ext, pkgBytes)
	if second.Status != uploads.Created || second.Name != "Budget (2)"+ext {
		t.Errorf("suffix: %+v", second)
	}
	assertSameTree(t, w, copyID, second.Item)
	if bad, err := items.CheckCounters(w.s.App, w.ws.Id); err != nil || len(bad) != 0 {
		t.Errorf("counters after suffixed upload: %v %v", bad, err)
	}

	// Replace keeps the folder and its pages (ids included) and applies the package.
	before := w.ids(copyID)
	changed := w.download(w.folder).Body.Bytes()
	deep, _ := w.s.App.FindRecordById("items", w.q1)
	deep.Set("doc", `{"t":{"type":"Paragraph","value":[{"text":"edited"}],"meta":{"order":0}}}`)
	if err := w.s.App.Save(deep); err != nil {
		t.Fatal(err)
	}
	changed = w.download(w.folder).Body.Bytes()
	if r := w.batch(target.Id, "replace", "Budget"+ext, changed); r.Status != uploads.Replaced || r.Item != copyID {
		t.Fatalf("replace: %+v", r)
	}
	if after := w.ids(copyID); strings.Join(before, ",") != strings.Join(after, ",") {
		t.Errorf("replace changed the set of items: %v -> %v", before, after)
	}
	assertSameTree(t, w, w.folder, copyID)
}

func TestReplaceTrashesPagesTheNewPackageLacksAndAddsNewOnes(t *testing.T) {
	w := newDpagesWorld(t)
	ext := types.PageFolderExtension()
	target := testutil.CreateItem(t, w.s.App, w.ws, "", "Target", types.TypeFolder)
	first := w.batch(target.Id, "suffix", "Budget"+ext, w.download(w.folder).Body.Bytes())

	// Drop Q2 (and Week 1 with it) from the original and add Q3, then replace the copy with the new package.
	if _, err := items.SoftDelete(w.s.App, w.q2); err != nil {
		t.Fatal(err)
	}
	w.page(w.folder, "Q3.dpage", imageDoc(w.shaB))
	res := w.batch(target.Id, "replace", "Budget"+ext, w.download(w.folder).Body.Bytes())
	if res.Status != uploads.Replaced || res.Item != first.Item {
		t.Fatalf("replace: %+v", res)
	}
	assertSameTree(t, w, w.folder, first.Item)
	if bad, err := items.CheckCounters(w.s.App, w.ws.Id); err != nil || len(bad) != 0 {
		t.Errorf("counters: %v %v", bad, err)
	}
}

func TestUploadKeepsIdsThatAreFreeAndTheNameRuleApplies(t *testing.T) {
	w := newDpagesWorld(t)
	ext := types.PageFolderExtension()
	pkgBytes := w.download(w.folder).Body.Bytes()
	original := w.ids(w.folder)

	// Take the original away for good, so its ids are free again.
	if _, err := items.SoftDelete(w.s.App, w.folder); err != nil {
		t.Fatal(err)
	}
	if err := items.PurgeRoot(w.s.App, w.folder); err != nil {
		t.Fatal(err)
	}
	res := w.batch("", "suffix", "Budget"+ext, pkgBytes)
	if res.Status != uploads.Created || res.Item != w.folder {
		t.Fatalf("upload: %+v, want the folder id %s kept", res, w.folder)
	}
	if got := w.ids(w.folder); strings.Join(got, ",") != strings.Join(original, ",") {
		t.Errorf("ids after the upload %v, want %v", got, original)
	}

	// The name rule: a page called Budget.dpage cannot sit beside the page folder Budget, so uploading it is suffixed.
	page := w.batch("", "suffix", "Budget.dpage", mustPagePackage(t))
	if page.Status != uploads.Created || page.Name != "Budget (2).dpage" {
		t.Errorf("Budget.dpage beside the page folder: %+v, want Budget (2).dpage", page)
	}
	// And the other way round: a page folder Notes beside a page Notes.dpage becomes Notes (2).
	w.page("", "Notes.dpage", `{}`)
	notes := w.batch("", "suffix", "Notes"+ext, pkgBytes)
	if notes.Status != uploads.Created || notes.Name != "Notes (2)"+ext {
		t.Errorf("Notes.dpages beside Notes.dpage: %+v, want Notes (2).dpages", notes)
	}
}

func mustPagePackage(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := pkg.Write(&buf, pkg.Document{Type: types.TypePage, Doc: json.RawMessage(`{}`)}, nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestPageFolderUploadThroughTusAndInvalidPackages(t *testing.T) {
	w := newDpagesWorld(t)
	ext := types.PageFolderExtension()
	pkgBytes := w.download(w.folder).Body.Bytes()
	target := testutil.CreateItem(t, w.s.App, w.ws, "", "ViaTus", types.TypeFolder)

	if rec := w.tus(target.Id, "suffix", "Budget"+ext, pkgBytes); rec.Code != http.StatusNoContent {
		t.Fatalf("tus upload = %d %s", rec.Code, rec.Body)
	}
	created := w.folderNamed(target.Id, "Budget")
	assertSameTree(t, w, w.folder, created)

	// A package that does not validate becomes a plain file with a warning, as for the other packages.
	bad := w.batch(target.Id, "suffix", "Broken"+ext, []byte("this is not a zip"))
	if bad.Status != uploads.Created || bad.Type != types.TypeFile || bad.Warning == "" {
		t.Errorf("invalid package: %+v, want a plain file with a warning", bad)
	}
	// A page package is a .dpage; handed in as .dpages it is a page folder with only its index.
	solo := w.batch(target.Id, "suffix", "Solo"+ext, mustPagePackage(t))
	if solo.Status != uploads.Created || solo.Type != types.TypeFolder {
		t.Errorf("index-only package: %+v", solo)
	}
	// Subpages inside a .dpage package are not allowed: it stays a plain file with a warning.
	two := w.batch(target.Id, "suffix", "TooMuch.dpage", pkgBytes)
	if two.Type != types.TypeFile || two.Warning == "" {
		t.Errorf(".dpage holding subpages: %+v, want a plain file with a warning", two)
	}
}

func TestCopyOfAPageFolderIsStillOnePackage(t *testing.T) {
	w := newDpagesWorld(t)
	target := testutil.CreateItem(t, w.s.App, w.ws, "", "Copies", types.TypeFolder)
	ids, err := items.Copy(w.s.App, w.user.Id, []string{w.folder}, target.Id)
	if err != nil || len(ids) != 1 {
		t.Fatalf("copy: %v %v", ids, err)
	}
	original, copied := w.download(w.folder), w.download(ids[0])
	if copied.Code != http.StatusOK || copied.Body.Len() != original.Body.Len() {
		t.Errorf("package of the copy: %d, %d bytes; the original %d bytes", copied.Code, copied.Body.Len(), original.Body.Len())
	}
	assertSameTree(t, w, w.folder, ids[0])
	if got := zipEntries(t, w.zip(target.Id).Body.Bytes()); len(got) != 2 {
		t.Errorf("zip of the folder holding the copy: %v", sortedKeys(got))
	}
}
