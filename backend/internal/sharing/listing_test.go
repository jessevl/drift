// @file listing_test.go
// @description Tests the public folder listing (paging, order, nothing hidden or from the trash, no secrets in the rows), the page-folder and zip behaviors of a shared page with subpages, and that the lookups of a visitor use indexes.
package sharing_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
)

func TestPublicListingPagesInOrderAndHidesWhatItShould(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Shared", types.TypeFolder)
	w.item(folder.Id, "Sub", types.TypeFolder)
	for _, name := range []string{"c.txt", "a.txt", "b.txt"} {
		w.file(folder.Id, name, []byte(name))
	}
	gone := w.file(folder.Id, "gone.txt", []byte("gone"))
	if _, err := items.SoftDelete(w.s.App, gone.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET hidden = 1 WHERE id IN (SELECT id FROM items WHERE parent = {:p} AND name = 'b.txt')").Bind(dbx.Params{"p": folder.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	token, _ := w.share(folder.Id, `{}`)

	var names []string
	cursor := ""
	for pages := 0; pages < 5; pages++ {
		code, body := w.pub(token, "/items/root/children?limit=2&cursor="+cursor)
		if code != http.StatusOK {
			t.Fatalf("children = %d %s", code, body)
		}
		var page struct {
			Items []map[string]any `json:"items"`
			Next  string           `json:"next"`
		}
		if err := json.Unmarshal(body, &page); err != nil {
			t.Fatal(err)
		}
		for _, it := range page.Items {
			names = append(names, it["name"].(string))
			for _, secret := range []string{"path", "workspace", "createdBy", "updatedBy", "doc", "docText", "tokenHash"} {
				if _, ok := it[secret]; ok {
					t.Errorf("a listed row carries %q", secret)
				}
			}
		}
		if page.Next == "" {
			break
		}
		cursor = page.Next
	}
	want := []string{"Sub", "a.txt", "c.txt"}
	if strings.Join(names, ",") != strings.Join(want, ",") {
		t.Fatalf("listed %v, want %v (folders first, then by name; no hidden or trashed rows)", names, want)
	}
	_, all := w.pub(token, "/items/root/children?limit=200&cursor=")
	if !strings.Contains(string(all), `"next":""`) {
		t.Errorf("a short listing must end with an empty cursor: %s", all)
	}
	if code := w.status(token, "/items/root/children?cursor=garbage"); code != http.StatusBadRequest {
		t.Errorf("a bad cursor = %d", code)
	}
}

func TestAPageFolderLinkServesItsPackageAndItsSubpages(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Handbook", types.TypeFolder)
	index := w.item(folder.Id, "Start", types.TypePage)
	sub := w.item(folder.Id, "Chapter", types.TypePage)
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET `index` = {:i} WHERE id = {:f}").Bind(dbx.Params{"i": index.Id, "f": folder.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	outside := w.item("", "Elsewhere", types.TypePage)
	token, _ := w.share(folder.Id, `{"allowDownload":true}`)

	// The page folder answers with its first page, and the subpages are reachable inside the share.
	if code := w.status(token, "/items/root/page"); code != http.StatusOK {
		t.Errorf("the first page = %d", code)
	}
	if code := w.status(token, "/items/"+sub.Id+"/page"); code != http.StatusOK {
		t.Errorf("a subpage = %d", code)
	}
	if code := w.status(token, "/items/"+outside.Id+"/page"); code != http.StatusNotFound {
		t.Errorf("a page outside = %d", code)
	}
	// It downloads as one .dpages package, not as a folder.
	code, body := w.pub(token, "/items/root/download")
	if code != http.StatusOK || len(body) < 4 || string(body[:2]) != "PK" {
		t.Fatalf("package download = %d (%d bytes)", code, len(body))
	}
}

func TestVisitorLookupsUseIndexes(t *testing.T) {
	w := newWorld(t, generous())
	plan := testutil.ExplainPlan(t, w.s.App, "SELECT id FROM shares WHERE tokenHash = {:h}", dbx.Params{"h": "x"})
	if !strings.Contains(plan, "idx_shares_token") {
		t.Errorf("the share lookup does not use its unique index:\n%s", plan)
	}
	plan = testutil.ExplainPlan(t, w.s.App, "SELECT id FROM file_requests WHERE tokenHash = {:h}", dbx.Params{"h": "x"})
	if !strings.Contains(plan, "idx_file_requests_token") {
		t.Errorf("the request lookup does not use its unique index:\n%s", plan)
	}
	plan = testutil.ExplainPlan(t, w.s.App, "SELECT id FROM shares WHERE workspace = {:w} AND createdBy = {:u} ORDER BY created DESC", dbx.Params{"w": "w", "u": "u"})
	if !strings.Contains(plan, "idx_shares_ws_creator") {
		t.Errorf("the Shared view query does not use its index:\n%s", plan)
	}
}
