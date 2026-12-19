// @file pagefolder_test.go
// @description WebDAV GET, HEAD and PUT of a page folder as one .dpages file: real size and ETag (changing with any subpage), a replacing PUT with If-Match, conflict copies for stale or missing If-Match, and creating a page folder by PUT.
package webdav_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/config"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/types/pkg"
)

func davDoc(text string) json.RawMessage {
	return json.RawMessage(`{"b":{"type":"Paragraph","value":[{"children":[{"text":"` + text + `"}]}],"meta":{"order":0}}}`)
}

// budgetFolder builds Budget.dpages: an index page with a subpage Sub and a nested page folder Deep holding Leaf.
func (e *env) budgetFolder() (folder, sub string) {
	e.t.Helper()
	page := func(parent, name, text string) string {
		rec := testutil.CreateItem(e.t, e.s.App, e.ws, parent, name, types.TypePage)
		rec.Set("doc", string(davDoc(text)))
		if err := e.s.App.Save(rec); err != nil {
			e.t.Fatal(err)
		}
		return rec.Id
	}
	index := page("", "Budget.dpage", "index")
	f, _, err := items.Promote(e.s.App, e.user.Id, index, items.ConflictError)
	if err != nil {
		e.t.Fatal(err)
	}
	sub = page(f.ID, "Sub.dpage", "sub")
	deep := page(f.ID, "Deep.dpage", "deep")
	df, _, err := items.Promote(e.s.App, e.user.Id, deep, items.ConflictError)
	if err != nil {
		e.t.Fatal(err)
	}
	page(df.ID, "Leaf.dpage", "leaf")
	return f.ID, sub
}

func readTree(t *testing.T, body string) *pkg.Package {
	t.Helper()
	p, err := pkg.ReadTree(strings.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatalf("not a page folder package: %v", err)
	}
	return p
}

// withPages rebuilds the package of p with the changes fn makes to the subpages.
func withPages(t *testing.T, p *pkg.Package, fn func(pages []pkg.Page) []pkg.Page) string {
	t.Helper()
	var buf bytes.Buffer
	d := pkg.Document{Type: types.TypePage, Meta: p.Tree.Meta, Doc: p.Tree.Doc, ID: p.Tree.ID, Folder: p.Tree.Folder, Pages: fn(p.Tree.Children)}
	if err := pkg.Write(&buf, d, nil); err != nil {
		t.Fatal(err)
	}
	return buf.String()
}

func TestPageFolderGetHeadAndSizeMatch(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.budgetFolder()

	got := e.do("GET", e.at("/Budget.dpages"), "")
	if got.Status != http.StatusOK {
		t.Fatalf("GET = %d %s", got.Status, got.Body)
	}
	tree := readTree(t, got.Body).Tree
	if len(tree.Children) != 2 || tree.Children[0].Name != "Deep" || len(tree.Children[0].Children) != 1 || tree.Children[1].Name != "Sub" {
		t.Fatalf("package tree = %+v", tree)
	}
	if got.Header.Get("Content-Length") != strconv.Itoa(len(got.Body)) {
		t.Errorf("Content-Length %s, body %d bytes", got.Header.Get("Content-Length"), len(got.Body))
	}
	etag := got.Header.Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}

	head := e.do("HEAD", e.at("/Budget.dpages"), "")
	if head.Status != http.StatusOK || head.Header.Get("Content-Length") != strconv.Itoa(len(got.Body)) || head.Header.Get("ETag") != etag {
		t.Errorf("HEAD = %d, length %s, etag %s", head.Status, head.Header.Get("Content-Length"), head.Header.Get("ETag"))
	}

	// PROPFIND reports the same size and tag, and no collection.
	r := e.do("PROPFIND", e.at("/Budget.dpages"), "", "Depth", "0")
	if !strings.Contains(r.Body, ">"+strconv.Itoa(len(got.Body))+"<") || !strings.Contains(r.Body, strings.ReplaceAll(etag, `"`, "&#34;")) && !strings.Contains(r.Body, etag) {
		t.Errorf("PROPFIND does not carry size %d and tag %s:\n%s", len(got.Body), etag, r.Body)
	}

	// A range request works on the package.
	part := e.do("GET", e.at("/Budget.dpages"), "", "Range", "bytes=0-3")
	if part.Status != http.StatusPartialContent || len(part.Body) != 4 || !strings.HasPrefix(part.Body, "PK") {
		t.Errorf("Range = %d %q", part.Status, part.Body)
	}
}

func TestPageFolderETagChangesWhenAnySubpageChanges(t *testing.T) {
	e := newEnv(t, config.Config{})
	_, sub := e.budgetFolder()
	tag := func() string { return e.do("HEAD", e.at("/Budget.dpages"), "").Header.Get("ETag") }
	first := tag()
	if again := tag(); again != first {
		t.Fatalf("ETag is not stable: %s then %s", first, again)
	}

	rec, _ := e.s.App.FindRecordById("items", sub)
	rec.Set("doc", string(davDoc("changed")))
	if err := e.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	second := tag()
	if second == first {
		t.Error("ETag unchanged after a subpage changed")
	}

	// A change two levels down counts too, and so does removing a page.
	leaf, _ := e.s.App.FindFirstRecordByData("items", "name", "Leaf.dpage")
	leaf.Set("doc", string(davDoc("changed deep")))
	if err := e.s.App.Save(leaf); err != nil {
		t.Fatal(err)
	}
	third := tag()
	if third == second {
		t.Error("ETag unchanged after a nested subpage changed")
	}
	if _, err := items.SoftDelete(e.s.App, sub); err != nil {
		t.Fatal(err)
	}
	if tag() == third {
		t.Error("ETag unchanged after a subpage was deleted")
	}
}

func TestPageFolderPutReplacesWithIfMatchAndMakesConflictCopies(t *testing.T) {
	e := newEnv(t, config.Config{})
	folder, sub := e.budgetFolder()

	original := e.do("GET", e.at("/Budget.dpages"), "")
	etag := original.Header.Get("ETag")
	p := readTree(t, original.Body)

	// Edit Sub, add a page, drop Deep: the PUT with the tag we read replaces the page folder in place.
	edited := withPages(t, p, func(pages []pkg.Page) []pkg.Page {
		var out []pkg.Page
		for _, pg := range pages {
			switch pg.Name {
			case "Sub":
				pg.Doc = davDoc("edited over webdav")
				out = append(out, pg)
			}
		}
		return append(out, pkg.Page{Name: "Added", Doc: davDoc("new page")})
	})
	r := e.do("PUT", e.at("/Budget.dpages"), edited, "If-Match", etag)
	if r.Status != http.StatusNoContent && r.Status != http.StatusCreated && r.Status != http.StatusOK {
		t.Fatalf("PUT with the current ETag = %d %s", r.Status, r.Body)
	}
	if r.Header.Get("X-Drift-Conflict") != "" {
		t.Errorf("a PUT with the current ETag made a conflict copy")
	}
	if text := e.docText(sub); !strings.Contains(text, "edited over webdav") {
		t.Errorf("Sub holds %q, want the PUT content (same page, same id)", text)
	}
	if n := e.count("name = 'Added.dpage' AND deleted = ''", dbx.Params{}); n != 1 {
		t.Errorf("Added page not created")
	}
	if n := e.count("name = 'Deep' AND deleted = ''", dbx.Params{}); n != 0 {
		t.Errorf("Deep (not in the package) is still live")
	}
	if n := e.count("type = 'folder' AND name = 'Budget' AND deleted = ''", dbx.Params{}); n != 1 {
		t.Errorf("%d Budget folders after the PUT, want 1", n)
	}
	if mismatches, err := items.CheckCounters(e.s.App, e.ws.Id); err != nil || len(mismatches) != 0 {
		t.Errorf("counters: %v %v", mismatches, err)
	}
	fresh := e.do("GET", e.at("/Budget.dpages"), "")
	if fresh.Header.Get("ETag") == etag {
		t.Errorf("ETag did not change after the PUT")
	}
	if got := readTree(t, fresh.Body).Tree; len(got.Children) != 2 {
		t.Errorf("package after the PUT has %d subpages, want Added and Sub", len(got.Children))
	}

	// The old tag is stale now: the upload is kept as a conflict copy and the original is left alone.
	stale := e.do("PUT", e.at("/Budget.dpages"), original.Body, "If-Match", etag)
	if stale.Status != http.StatusCreated || stale.Header.Get("X-Drift-Conflict") != "true" ||
		!strings.HasSuffix(stale.Header.Get("Location"), "/Budget%20%28conflict%29.dpages") {
		t.Fatalf("stale PUT = %d, conflict %q, location %q", stale.Status, stale.Header.Get("X-Drift-Conflict"), stale.Header.Get("Location"))
	}
	copyID := e.itemID("", "Budget (conflict)")
	var index string
	if err := e.s.App.DB().NewQuery("SELECT `index` FROM items WHERE id = {:id}").Bind(dbx.Params{"id": copyID}).Row(&index); err != nil || index == "" {
		t.Errorf("the conflict copy is not a page folder: %q %v", index, err)
	}
	if text := e.docText(sub); !strings.Contains(text, "edited over webdav") {
		t.Errorf("the original lost its edit to the stale upload: %q", text)
	}
	if got := e.do("GET", e.at("/Budget%20(conflict).dpages"), ""); got.Status != http.StatusOK || len(readTree(t, got.Body).Tree.Children) != 2 {
		t.Errorf("GET of the conflict copy = %d", got.Status)
	}
	_ = folder

	// No If-Match on a native item is a conflict too (Finder always lands here).
	again := e.do("PUT", e.at("/Budget.dpages"), edited)
	if again.Status != http.StatusCreated || again.Header.Get("X-Drift-Conflict") != "true" {
		t.Errorf("PUT without If-Match = %d, conflict %q", again.Status, again.Header.Get("X-Drift-Conflict"))
	}
}

func TestPageFolderPutCreatesAPageFolderAndRejectsGarbage(t *testing.T) {
	e := newEnv(t, config.Config{})
	var buf bytes.Buffer
	d := pkg.Document{Type: types.TypePage, Doc: davDoc("hello"), ID: "aaaaaaaaaaaaaaa", Folder: "bbbbbbbbbbbbbbb",
		Pages: []pkg.Page{{Name: "One", Doc: davDoc("1")}}}
	if err := pkg.Write(&buf, d, nil); err != nil {
		t.Fatal(err)
	}
	if r := e.do("PUT", e.at("/Fresh.dpages"), buf.String()); r.Status != http.StatusCreated {
		t.Fatalf("PUT of a new page folder = %d %s", r.Status, r.Body)
	}
	if got := e.list("/"); !contains(got, "/Fresh.dpages") || contains(got, "/Fresh") {
		t.Errorf("listing = %v, want Fresh.dpages as a file", got)
	}
	if n := e.count("type = 'page' AND name IN ('Fresh.dpage', 'One.dpage')", dbx.Params{}); n != 2 {
		t.Errorf("%d pages created, want the index and its subpage", n)
	}
	// Round trip through GET.
	back := e.do("GET", e.at("/Fresh.dpages"), "")
	if tree := readTree(t, back.Body).Tree; len(tree.Children) != 1 || tree.Children[0].Name != "One" || tree.ID != "aaaaaaaaaaaaaaa" {
		t.Errorf("package read back: %+v", tree)
	}

	// Garbage becomes a plain file next to it (suffixed, because the page folder holds the name), not an error.
	if r := e.do("PUT", e.at("/Other.dpages"), "not a package"); r.Status != http.StatusCreated {
		t.Errorf("PUT of garbage = %d", r.Status)
	}
	if n := e.count("type = 'file' AND name = 'Other.dpages'", dbx.Params{}); n != 1 {
		t.Errorf("the invalid package was not stored as a plain file")
	}
}
