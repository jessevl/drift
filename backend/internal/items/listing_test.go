// @file listing_test.go
// @description Tests folder listing: keyset pagination returns every row exactly once for every sort and direction (including ties), filters, limits, and never includes documents.
package items

import (
	"drift/internal/namekey"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// secretDoc is a page whose last block lies beyond both the excerpt and the preview blocks.
func secretDoc() string {
	var blocks []string
	for i := 0; i < 6; i++ {
		text := strings.Repeat("filler ", 40)
		if i == 5 {
			text = "hidden-tail-marker"
		}
		blocks = append(blocks, fmt.Sprintf(`"b%d":{"type":"Paragraph","value":[{"children":[{"text":%q}]}],"meta":{"order":%d}}`, i, text, i))
	}
	return "{" + strings.Join(blocks, ",") + "}"
}

// listingFixture fills a folder with folders, pages and files whose names, timestamps and sizes collide on purpose.
func listingFixture(t *testing.T) (*world, string, map[string]bool) {
	w := newWorld(t)
	dir := w.add("", "Listing", types.TypeFolder)
	want := map[string]bool{}
	for i := 0; i < 130; i++ {
		var rec string
		switch i % 4 {
		case 0:
			rec = w.add(dir.Id, fmt.Sprintf("Folder %02d", i%17), types.TypeFolder).Id
		case 1:
			r := w.add(dir.Id, fmt.Sprintf("page-%02d.dpage", i), types.TypePage)
			r.Set("doc", secretDoc())
			if err := w.app.Save(r); err != nil {
				t.Fatal(err)
			}
			rec = r.Id
		default:
			rec = w.addFile(dir.Id, fmt.Sprintf("File %02d.bin", i), (i%5)*100).Id
		}
		want[rec] = true
	}
	// Ties: many items share the same `updated`, and mixed-case names sort together.
	if _, err := w.app.DB().NewQuery(`UPDATE items SET updated = '2026-03-01 10:00:00.000Z' WHERE parent = {:p} AND rowid % 3 = 0`).Bind(dbx.Params{"p": dir.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.DB().NewQuery(`UPDATE items SET name = 'Zeta ' || substr(name, 1, 3) || upper(substr(id, 1, 6)) WHERE parent = {:p} AND type = 'file' AND rowid % 7 = 0`).Bind(dbx.Params{"p": dir.Id}).Execute(); err != nil {
		t.Fatal(err)
	}

	// Rows that must never appear: trashed, hidden.
	hidden := w.addFile(dir.Id, "._junk", 1)
	gone := w.addFile(dir.Id, "gone.bin", 1)
	if _, err := w.app.DB().NewQuery("UPDATE items SET hidden = 1 WHERE id = {:id}").Bind(dbx.Params{"id": hidden.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := SoftDelete(w.app, gone.Id); err != nil {
		t.Fatal(err)
	}
	return w, dir.Id, want
}

func TestListingPaginatesEveryRowExactlyOnce(t *testing.T) {
	w, dir, want := listingFixture(t)

	for _, sortBy := range []string{"name", "updated", "created", "kind", "size"} {
		for _, desc := range []bool{false, true} {
			for _, mixed := range []bool{false, true} {
				for _, limit := range []int{1, 7, 50, 500} {
					name := fmt.Sprintf("%s desc=%v mixed=%v limit=%d", sortBy, desc, mixed, limit)
					t.Run(name, func(t *testing.T) {
						params := ListParams{Workspace: w.ws.Id, Parent: dir, Sort: sortBy, Desc: desc, Mixed: mixed, Limit: limit}
						seen := map[string]bool{}
						var order []ListItem
						pages := 0
						for {
							page, err := ListChildren(w.app, params)
							if err != nil {
								t.Fatal(err)
							}
							pages++
							if len(page.Items) > limit {
								t.Fatalf("page of %d items exceeds the limit %d", len(page.Items), limit)
							}
							for _, it := range page.Items {
								if seen[it.ID] {
									t.Fatalf("item %s (%s) returned twice", it.ID, it.Name)
								}
								seen[it.ID] = true
								order = append(order, it)
							}
							if page.NextCursor == nil {
								break
							}
							params.Cursor = *page.NextCursor
							if pages > 200 {
								t.Fatal("pagination does not terminate")
							}
						}
						if len(seen) != len(want) {
							t.Fatalf("saw %d items, want %d", len(seen), len(want))
						}
						for id := range want {
							if !seen[id] {
								t.Errorf("item %s was never returned", id)
							}
						}
						assertOrdered(t, order, sortBy, desc, mixed)
					})
				}
			}
		}
	}
}

// plainFolder is a folder without an index page; page folders list among the files.
func plainFolder(it ListItem) bool { return it.Type == types.TypeFolder && it.Index == "" }

// assertOrdered checks the order promised by the listing: folders first for every sort, then the sort key with id as tiebreaker.
func assertOrdered(t *testing.T, items []ListItem, sortBy string, desc, mixed bool) {
	t.Helper()
	less := func(a, b ListItem) bool {
		if !mixed && plainFolder(a) != plainFolder(b) {
			return plainFolder(a)
		}
		switch sortBy {
		case "name":
			if x, y := namekey.Natural(a.Name), namekey.Natural(b.Name); x != y {
				return x < y
			}
		case "updated":
			if a.Updated != b.Updated {
				return a.Updated < b.Updated
			}
		case "created":
			if a.Created != b.Created {
				return a.Created < b.Created
			}
		case "kind":
			if a.Type != b.Type {
				return a.Type < b.Type
			}
			if x, y := namekey.Natural(a.Name), namekey.Natural(b.Name); x != y {
				return x < y
			}
		case "size":
			if a.Size != b.Size {
				return a.Size < b.Size
			}
		}
		return a.ID < b.ID
	}
	expected := append([]ListItem(nil), items...)
	sort.SliceStable(expected, func(i, j int) bool {
		if desc {
			if !mixed && plainFolder(expected[i]) != plainFolder(expected[j]) {
				return plainFolder(expected[i]) // folders stay first when descending
			}
			return less(expected[j], expected[i])
		}
		return less(expected[i], expected[j])
	})
	for i := range items {
		if items[i].ID != expected[i].ID {
			t.Fatalf("position %d: got %q (%s), want %q (%s)", i, items[i].Name, items[i].ID, expected[i].Name, expected[i].ID)
		}
	}
}

func TestListingExcludesHiddenTrashedAndDocuments(t *testing.T) {
	w, dir, _ := listingFixture(t)
	page, err := ListChildren(w.app, ListParams{Workspace: w.ws.Id, Parent: dir, Sort: "name", Limit: 500})
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range page.Items {
		if it.Name == "._junk" || it.Name == "gone.bin" {
			t.Errorf("%q must not be listed", it.Name)
		}
	}

	raw, _ := json.Marshal(page)
	for _, banned := range []string{`"doc"`, `"docText"`, "hidden-tail-marker"} {
		if strings.Contains(string(raw), banned) {
			t.Errorf("the listing contains %s", banned)
		}
	}
	var decoded struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("listing is not valid JSON: %v", err)
	}
	for _, key := range []string{"id", "name", "type", "parent", "size", "updated", "excerpt", "previewStructured", "tags", "nativeCount", "lazyCount", "hidden"} {
		if _, ok := decoded.Items[0][key]; !ok {
			t.Errorf("listing item lacks %q", key)
		}
	}
}

func TestListingFiltersAndRoot(t *testing.T) {
	w, dir, _ := listingFixture(t)

	t.Run("types filter", func(t *testing.T) {
		for _, sortBy := range []string{"name", "updated"} {
			page, err := ListChildren(w.app, ListParams{Workspace: w.ws.Id, Parent: dir, Sort: sortBy, Limit: 500, Types: []string{types.TypePage}})
			if err != nil {
				t.Fatal(err)
			}
			if len(page.Items) != 33 {
				t.Errorf("%s: %d pages, want 33", sortBy, len(page.Items))
			}
			for _, it := range page.Items {
				if it.Type != types.TypePage {
					t.Errorf("%s: got a %s", sortBy, it.Type)
				}
			}
		}
		page, _ := ListChildren(w.app, ListParams{Workspace: w.ws.Id, Parent: dir, Sort: "name", Limit: 500, Types: []string{types.TypeFolder}})
		if len(page.Items) != 33 {
			t.Errorf("%d folders, want 33", len(page.Items))
		}
	})
	t.Run("the workspace root lists system folders", func(t *testing.T) {
		page, err := ListChildren(w.app, ListParams{Workspace: w.ws.Id, Parent: "", Sort: "name", Limit: 50})
		if err != nil {
			t.Fatal(err)
		}
		var names []string
		for _, it := range page.Items {
			names = append(names, it.Name)
		}
		if strings.Join(names, ",") != "Bases,Listing,Pages,Tasks,Whiteboards" {
			t.Errorf("root = %v", names)
		}
		if page.NextCursor != nil {
			t.Error("a short listing must not have a next cursor")
		}
	})
	t.Run("an empty folder", func(t *testing.T) {
		empty := w.add("", "Empty", types.TypeFolder)
		page, err := ListChildren(w.app, ListParams{Workspace: w.ws.Id, Parent: empty.Id, Sort: "size", Limit: 5})
		if err != nil || page.Items == nil || len(page.Items) != 0 || page.NextCursor != nil {
			t.Errorf("page = %+v err = %v", page, err)
		}
	})
}

func query(kv ...string) url.Values {
	q := url.Values{}
	for i := 0; i < len(kv); i += 2 {
		q.Set(kv[i], kv[i+1])
	}
	return q
}

func TestParseListParams(t *testing.T) {
	p, err := ParseListParams(query())
	if err != nil || p.Sort != "name" || p.Desc || p.Limit != DefaultListLimit || p.Shape != ShapeFull {
		t.Errorf("defaults: %+v %v", p, err)
	}
	if p, _ = ParseListParams(query("sort", "size", "dir", "desc", "limit", "9999", "types", "page,folder", "view", "grid")); p.Limit != MaxListLimit || !p.Desc || len(p.Types) != 2 || p.Shape != ShapeTiles {
		t.Errorf("clamped: %+v", p)
	}
	p, err = ParseListParams(query("ext", "PDF,.jpg", "kinds", "image,page", "by", "u1", "tags", "red", "modified", "week"))
	if err != nil || strings.Join(p.Filters.Exts, ",") != ".pdf,.jpg" || len(p.Filters.Kinds) != 2 || p.Filters.ModifiedSince == "" {
		t.Errorf("filters: %+v %v", p.Filters, err)
	}
	for _, bad := range []url.Values{query("sort", "color"), query("dir", "sideways"), query("limit", "0"), query("limit", "x"), query("types", "page,nope"),
		query("view", "mosaic"), query("ext", "a b"), query("kinds", "nope"), query("modified", "decade")} {
		if _, err := ParseListParams(bad); apiStatus(err) != http.StatusBadRequest {
			t.Errorf("%v accepted", bad)
		}
	}
	w := newWorld(t)
	_, err = ListChildren(w.app, ListParams{Workspace: w.ws.Id, Sort: "name", Limit: 5, Cursor: "!!!"})
	wantStatus(t, err, http.StatusBadRequest)
}

// The workspace root lists folders first in every sort and direction, across page boundaries.
func TestRootListingPutsFoldersFirstInEverySort(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 6; i++ {
		w.addFile("", fmt.Sprintf("File %d.bin", i), i*10)
		w.add("", fmt.Sprintf("Folder %d", i), types.TypeFolder)
	}
	// A page folder sorts among the files whatever its name: "Aardvark" would come first among the folders by name.
	book := w.add("", "Aardvark", types.TypeFolder)
	if _, err := w.app.DB().NewQuery("UPDATE items SET `index` = {:i} WHERE id = {:id}").Bind(dbx.Params{"i": "page-index", "id": book.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	for _, sortBy := range []string{"name", "updated", "size"} {
		for _, desc := range []bool{false, true} {
			params := ListParams{Workspace: w.ws.Id, Parent: "", Sort: sortBy, Desc: desc, Limit: 5}
			var order []ListItem
			for pages := 0; pages < 10; pages++ {
				page, err := ListChildren(w.app, params)
				if err != nil {
					t.Fatal(err)
				}
				order = append(order, page.Items...)
				if page.NextCursor == nil {
					break
				}
				params.Cursor = *page.NextCursor
			}
			folders := 0
			for _, it := range order {
				if plainFolder(it) {
					folders++
				}
			}
			if folders < 6 || len(order) < 13 {
				t.Fatalf("%s desc=%v: listed %d rows with %d folders", sortBy, desc, len(order), folders)
			}
			for i, it := range order {
				if isFolder := plainFolder(it); isFolder != (i < folders) {
					t.Errorf("%s desc=%v: row %d (%s) breaks folders-first", sortBy, desc, i, it.Name)
				}
			}
			assertOrdered(t, order, sortBy, desc, false)
		}
	}
}

func TestListingParamsAcceptNewSortsAndFoldersSwitch(t *testing.T) {
	for _, q := range []string{"sort=created", "sort=kind&dir=desc", "folders=mixed", "folders=first"} {
		vals, _ := url.ParseQuery(q)
		if _, err := ParseListParams(vals); err != nil {
			t.Errorf("%s: %v", q, err)
		}
	}
	for _, q := range []string{"sort=color", "folders=last"} {
		vals, _ := url.ParseQuery(q)
		if _, err := ParseListParams(vals); err == nil {
			t.Errorf("%s should be refused", q)
		}
	}
}

func TestListingNamesSortNaturally(t *testing.T) {
	w, dir, _ := listingFixture(t)
	for _, n := range []string{"nat1.txt", "nat10.txt", "nat2.txt", "NAT3.txt", "nat100.txt"} {
		w.addFile(dir, n, 1)
	}
	page, err := ListChildren(w.app, ListParams{Workspace: w.ws.Id, Parent: dir, Sort: "name", Limit: 500})
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, it := range page.Items {
		if strings.HasPrefix(strings.ToLower(it.Name), "nat") {
			got = append(got, it.Name)
		}
	}
	want := []string{"nat1.txt", "nat2.txt", "NAT3.txt", "nat10.txt", "nat100.txt"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("got %v, want %v", got, want)
	}
}
