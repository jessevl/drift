// @file listing_filters_test.go
// @description Tests the listing filters, the page-folder rule (a page folder is one page named .dpages or .dpage), view shapes, the ETag, the per-type counts and the trash listing.
package items

import (
	"net/http"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

// filterFixture holds one of each kind of child, including a page folder with subpages and one without.
type filterFixture struct {
	*world
	dir string
}

func newFilterFixture(t *testing.T) *filterFixture {
	w := newWorld(t)
	dir := w.add("", "Mixed", types.TypeFolder).Id
	f := &filterFixture{world: w, dir: dir}
	f.file("Report.pdf", "application/pdf")
	f.file("Photo.JPG", "image/jpeg")
	f.file("clip.mp4", "video/mp4")
	f.file("notes.txt", "text/plain")
	f.file("data.bin", "application/octet-stream")
	w.add(dir, "Plain", types.TypeFolder)
	w.add(dir, "Lone.dpage", types.TypePage)
	w.add(dir, "List.dtasks", types.TypeTasks)

	// "Budget" has a subpage, "Solo" only its index page.
	budget := w.add(dir, "Budget.dpage", types.TypePage)
	if _, _, err := Promote(w.app, w.user.Id, budget.Id, ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	w.add(w.byName(dir, "Budget"), "Sub.dpage", types.TypePage)
	solo := w.add(dir, "Solo.dpage", types.TypePage)
	if _, _, err := Promote(w.app, w.user.Id, solo.Id, ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	return f
}

func (w *world) byName(parent, name string) string {
	w.t.Helper()
	var id string
	if err := w.app.DB().NewQuery("SELECT id FROM items WHERE parent = {:p} AND name = {:n} AND deleted = ''").Bind(dbx.Params{"p": parent, "n": name}).Row(&id); err != nil {
		w.t.Fatalf("find %s: %v", name, err)
	}
	return id
}

func (f *filterFixture) file(name, mime string) *core.Record {
	rec := f.addFile(f.dir, name, 10)
	if _, err := f.app.DB().NewQuery("UPDATE items SET mime = {:m} WHERE id = {:id}").Bind(dbx.Params{"m": mime, "id": rec.Id}).Execute(); err != nil {
		f.t.Fatal(err)
	}
	return rec
}

func (f *filterFixture) list(q ...string) []string {
	f.t.Helper()
	p, err := ParseListParams(query(q...))
	if err != nil {
		f.t.Fatal(err)
	}
	p.Workspace, p.Parent = f.ws.Id, f.dir
	page, err := ListChildren(f.app, p)
	if err != nil {
		f.t.Fatal(err)
	}
	names := make([]string, len(page.Items))
	for i, it := range page.Items {
		names[i] = it.Name
	}
	sort.Strings(names)
	return names
}

func join(names []string) string { return strings.Join(names, ",") }

func TestFiltersByTypeKindAndExtension(t *testing.T) {
	f := newFilterFixture(t)

	// A page folder is a page: types=page finds it, types=folder does not, and its subpage is not in the folder.
	if got := join(f.list("types", "page")); got != "Budget,Lone.dpage,Solo" {
		t.Errorf("types=page = %s", got)
	}
	if got := join(f.list("types", "folder")); got != "Plain" {
		t.Errorf("types=folder = %s", got)
	}
	if got := join(f.list("types", "page,folder", "sort", "updated")); got != "Budget,Lone.dpage,Plain,Solo" {
		t.Errorf("types=page,folder = %s", got)
	}
	if got := join(f.list("kinds", "image,video")); got != "Photo.JPG,clip.mp4" {
		t.Errorf("kinds = %s", got)
	}
	if got := join(f.list("kinds", "other")); got != "data.bin" {
		t.Errorf("kinds=other = %s", got)
	}
	if got := join(f.list("kinds", "text,pdf")); got != "Report.pdf,notes.txt" {
		t.Errorf("kinds=text,pdf = %s", got)
	}
	if got := join(f.list("kinds", "document,slides,code")); got != "" {
		t.Errorf("kinds=document,slides,code = %s", got)
	}

	// Extensions are compared as shown: .dpages for the page folder with a subpage, .dpage for the others.
	if got := join(f.list("ext", ".dpages")); got != "Budget" {
		t.Errorf("ext=.dpages = %s", got)
	}
	if got := join(f.list("ext", "dpage")); got != "Lone.dpage,Solo" {
		t.Errorf("ext=dpage = %s", got)
	}
	if got := join(f.list("ext", "pdf,JPG")); got != "Photo.JPG,Report.pdf" {
		t.Errorf("ext=pdf,JPG = %s", got)
	}
	if got := join(f.list("ext", "pdf", "sort", "size", "dir", "desc")); got != "Report.pdf" {
		t.Errorf("flat sort with ext = %s", got)
	}
}

// The slides, text and code families are separate from the document family, as the client glyphs do.
func TestFiltersBySlidesTextAndCodeKinds(t *testing.T) {
	f := newFilterFixture(t)
	f.file("deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation")
	f.file("letter.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
	f.file("main.go", "application/octet-stream")
	f.file("config.json", "application/json")
	f.file("readme.md", "text/markdown")

	for kinds, want := range map[string]string{
		"slides":   "deck.pptx",
		"document": "letter.docx",
		"text":     "notes.txt,readme.md",
		"code":     "config.json,main.go",
		"other":    "data.bin",
	} {
		if got := join(f.list("kinds", kinds)); got != want {
			t.Errorf("kinds=%s = %s, want %s", kinds, got, want)
		}
	}
}

func TestFiltersByPersonTagsAndTime(t *testing.T) {
	f := newFilterFixture(t)
	a, b := f.byName(f.dir, "Report.pdf"), f.byName(f.dir, "notes.txt")
	for _, upd := range []struct{ id, by, tags, updated string }{
		{a, "userA", `["red","blue"]`, "2026-01-01 10:00:00.000Z"},
		{b, "userB", `["blue"]`, "2999-01-01 10:00:00.000Z"},
	} {
		if _, err := f.app.DB().NewQuery("UPDATE items SET updatedBy = {:by}, tags = {:tags}, updated = {:u} WHERE id = {:id}").
			Bind(dbx.Params{"by": upd.by, "tags": upd.tags, "u": upd.updated, "id": upd.id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	if got := join(f.list("by", "userA")); got != "Report.pdf" {
		t.Errorf("by = %s", got)
	}
	if got := join(f.list("tags", "blue")); got != "Report.pdf,notes.txt" {
		t.Errorf("tags=blue = %s", got)
	}
	if got := join(f.list("tags", "red")); got != "Report.pdf" {
		t.Errorf("tags=red = %s", got)
	}
	if got := join(f.list("modified", "week")); strings.Contains(got, "Report.pdf") || !strings.Contains(got, "notes.txt") {
		t.Errorf("modified=week = %s", got)
	}
}

func TestShapesLeaveOutWhatAViewDoesNotShow(t *testing.T) {
	f := newFilterFixture(t)
	id := f.byName(f.dir, "Photo.JPG")
	if _, err := f.app.DB().NewQuery(`UPDATE items SET thumbHash = 'abc', thumbs = '{"s":"x"}', excerpt = 'words', cover = '"asset:x"' WHERE id = {:id}`).
		Bind(dbx.Params{"id": id}).Execute(); err != nil {
		t.Fatal(err)
	}
	get := func(view string) ListItem {
		p, _ := ParseListParams(query("view", view, "ext", "jpg"))
		p.Workspace, p.Parent = f.ws.Id, f.dir
		page, err := ListChildren(f.app, p)
		if err != nil || len(page.Items) != 1 {
			t.Fatalf("%s: %v %v", view, page, err)
		}
		return page.Items[0]
	}
	table, grid, cards := get("table"), get("grid"), get("cards")
	if table.ThumbHash != "" || table.Thumbs != "" || table.Excerpt != "" || table.Cover != "" {
		t.Errorf("table row carries card/tile fields: %+v", table)
	}
	if grid.ThumbHash != "abc" || grid.Thumbs == "" || grid.Excerpt != "" {
		t.Errorf("grid row: %+v", grid)
	}
	if cards.ThumbHash != "abc" || cards.Excerpt != "words" || cards.Cover == "" {
		t.Errorf("cards row: %+v", cards)
	}
	if table.Name != "Photo.JPG" || table.Size != 10 || table.Mime != "image/jpeg" {
		t.Errorf("table row lost its own fields: %+v", table)
	}
}

func TestListingETag(t *testing.T) {
	f := newFilterFixture(t)
	etag := func(q ...string) string {
		p, err := ParseListParams(query(q...))
		if err != nil {
			t.Fatal(err)
		}
		p.Workspace, p.Parent = f.ws.Id, f.dir
		tag, err := ListingETag(f.app, p)
		if err != nil {
			t.Fatal(err)
		}
		return tag
	}
	base := etag()
	if etag() != base {
		t.Fatal("the validator of an unchanged listing changes")
	}
	if etag("sort", "size") == base || etag("view", "grid") == base || etag("ext", "pdf") == base || etag("limit", "5") == base {
		t.Error("the validator ignores the request")
	}

	changes := map[string]func(){
		"a file is added": func() { f.addFile(f.dir, "new.bin", 5) },
		"a child is renamed": func() {
			f.app.DB().NewQuery("UPDATE items SET name = 'renamed.bin', updated = '2999-02-02 00:00:00.000Z' WHERE id = {:id}").Bind(dbx.Params{"id": f.byName(f.dir, "new.bin")}).Execute()
		},
		"a child is trashed":    func() { SoftDelete(f.app, f.byName(f.dir, "renamed.bin")) },
		"background work":       func() { TouchListings(f.ws.Id, f.dir) },
		"a subpage is added":    func() { f.add(f.byName(f.dir, "Solo"), "Second.dpage", types.TypePage) },
		"a native file changes": func() { f.add(f.dir, "Another.dpage", types.TypePage) },
	}
	order := []string{"a file is added", "a child is renamed", "a child is trashed", "background work", "a subpage is added", "a native file changes"}
	prev := base
	for _, name := range order {
		changes[name]()
		now := etag()
		if now == prev {
			t.Errorf("%s: the validator did not change", name)
		}
		prev = now
	}
}

// A file added deep in a folder changes the counters shown on the folder's row in its parent's listing, so the
// parent's validator (the workspace root's included) must change, or a revalidating client keeps "42 items".
func TestListingETagFollowsAChildFolderCounters(t *testing.T) {
	f := newFilterFixture(t)
	etagOf := func(parent string) string {
		p, _ := ParseListParams(query())
		p.Workspace, p.Parent = f.ws.Id, parent
		tag, err := ListingETag(f.app, p)
		if err != nil {
			t.Fatal(err)
		}
		return tag
	}
	plain := f.byName(f.dir, "Plain")
	root, mixed := etagOf(""), etagOf(f.dir)
	f.addFile(plain, "deep.bin", 7)
	if etagOf(f.dir) == mixed {
		t.Error("the listing of the folder's parent keeps its validator after a file was added to a child folder")
	}
	if etagOf("") == root {
		t.Error("the root listing keeps its validator after a file was added two levels down")
	}
}

func TestCountsFollowThePageFolderRule(t *testing.T) {
	f := newFilterFixture(t)
	p, _ := ParseListParams(query())
	p.Workspace, p.Parent = f.ws.Id, f.dir
	counts, err := CountChildren(f.app, p)
	if err != nil {
		t.Fatal(err)
	}
	// 5 files, 1 plain folder, 3 pages (two page folders and a plain page), 1 task list.
	want := Counts{"all": 10, "file": 5, "folder": 1, "page": 3, "tasks": 1}
	for k, v := range want {
		if counts[k] != v {
			t.Errorf("counts[%s] = %d, want %d (%v)", k, counts[k], v, counts)
		}
	}
	// The tab never counts itself: types is ignored, the other filters apply.
	p, _ = ParseListParams(query("types", "file", "kinds", "image,page"))
	p.Workspace, p.Parent = f.ws.Id, f.dir
	counts, _ = CountChildren(f.app, p)
	if counts["all"] != 4 || counts["page"] != 3 || counts["file"] != 1 {
		t.Errorf("filtered counts = %v", counts)
	}
}

func TestTrashListingShowsRootsOnlyAndPageFoldersAsPages(t *testing.T) {
	f := newFilterFixture(t)
	plain := f.byName(f.dir, "Plain")
	f.add(plain, "inside.dpage", types.TypePage)
	budget := f.byName(f.dir, "Budget")
	for _, id := range []string{plain, budget, f.byName(f.dir, "Report.pdf")} {
		if _, err := SoftDelete(f.app, id); err != nil {
			t.Fatal(err)
		}
	}
	page, err := ListTrash(f.app, f.ws.Id, "", "2", "")
	if err != nil || len(page.Items) != 2 || page.NextCursor == nil {
		t.Fatalf("first page: %+v %v", page, err)
	}
	rest, err := ListTrash(f.app, f.ws.Id, *page.NextCursor, "2", "")
	if err != nil || len(rest.Items) != 1 || rest.NextCursor != nil {
		t.Fatalf("second page: %+v %v", rest, err)
	}
	seen := map[string]TrashItem{}
	for _, it := range append(page.Items, rest.Items...) {
		seen[it.ID] = it
		if it.Deleted == "" || it.ID != it.ID {
			t.Errorf("not a trash root: %+v", it)
		}
	}
	// "inside.dpage" went with its folder: it is not a root and not listed.
	if len(seen) != 3 || seen[plain].Name != "Plain" || seen[budget].Index == "" {
		t.Errorf("trash = %+v", seen)
	}
	// Each root says where it came from and who deleted it.
	if got := seen[plain]; got.Location != "Mixed" || got.LocationID != f.dir {
		t.Errorf("origin of the trashed folder: %+v", got)
	}
	if _, err := ListTrash(f.app, f.ws.Id, "!!", "", ""); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("bad cursor: %v", err)
	}
	if _, err := ListTrash(f.app, f.ws.Id, "", "", "sideways"); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("bad dir: %v", err)
	}
}

// dir=asc lists what was deleted longest ago first and pages with its own cursor; dir=desc is the exact reverse.
func TestTrashListingAscendingIsTheReverseOfDescending(t *testing.T) {
	f := newFilterFixture(t)
	for _, id := range []string{f.byName(f.dir, "Plain"), f.byName(f.dir, "Budget"), f.byName(f.dir, "Report.pdf")} {
		if _, err := SoftDelete(f.app, id); err != nil {
			t.Fatal(err)
		}
	}
	ids := func(dir string) []string {
		var out []string
		cursor := ""
		for {
			page, err := ListTrash(f.app, f.ws.Id, cursor, "1", dir)
			if err != nil {
				t.Fatal(err)
			}
			for _, it := range page.Items {
				out = append(out, it.ID)
			}
			if page.NextCursor == nil {
				return out
			}
			cursor = *page.NextCursor
		}
	}
	asc, desc := ids("asc"), ids("desc")
	if len(asc) != 3 || len(desc) != 3 {
		t.Fatalf("asc %v desc %v", asc, desc)
	}
	for i := range asc {
		if asc[i] != desc[len(desc)-1-i] {
			t.Errorf("asc %v is not the reverse of desc %v", asc, desc)
			break
		}
	}
}
