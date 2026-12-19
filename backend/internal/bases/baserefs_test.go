// @file baserefs_test.go
// @description Tests that a row write keeps item_links and item_assets of its base exactly as a full rebuild would, by applying only the references it added or removed: a page or file held by two rows stays until both drop it.
package bases_test

import (
	"fmt"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
)

func TestRowWritesKeepReferencesLikeARebuild(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Notes.dpage", types.TypePage)
	other := testutil.CreateItem(t, w.s.App, w.ws, "", "Other.dpage", types.TypePage)
	sha := strings.Repeat("cd", 32)
	file := func(s string) []map[string]any {
		return []map[string]any{{"blob": s, "name": "a.png", "size": 3, "mime": "image/png"}}
	}
	state := func() string {
		t.Helper()
		var links []string
		_ = w.s.App.DB().NewQuery("SELECT target FROM item_links WHERE source = {:s} ORDER BY target").Bind(dbx.Params{"s": w.base.Id}).Column(&links)
		var assets []string
		_ = w.s.App.DB().NewQuery("SELECT b.sha256 || ':' || b.refCount FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:s} ORDER BY b.sha256").Bind(dbx.Params{"s": w.base.Id}).Column(&assets)
		return fmt.Sprint(links, assets)
	}
	rebuilt := func() string {
		t.Helper()
		if err := w.s.App.RunInTransaction(func(tx core.App) error { return items.RefreshBaseDerived(tx, w.base.Id) }); err != nil {
			t.Fatal(err)
		}
		return state()
	}
	steps := []bases.Op{
		{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_page": cell(page.Id, hlc(1, "aa")), "f_files": cell(file(sha), hlc(1, "aa"))}},
		{Op: "create", ID: "aaaaaaaaaaaaaa2", Cells: map[string]bases.CellIn{"f_page": cell(page.Id, hlc(1, "aa")), "f_files": cell(file(sha), hlc(1, "aa"))}},
		{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_page": cell(other.Id, hlc(2, "aa")), "f_files": cell(nil, hlc(2, "aa"))}},
		{Op: "delete", ID: "aaaaaaaaaaaaaa2", HLC: hlc(3, "aa")},
		{Op: "restore", ID: "aaaaaaaaaaaaaa2"},
		{Op: "set", ID: "aaaaaaaaaaaaaa2", Cells: map[string]bases.CellIn{"f_page": cell(nil, hlc(4, "aa")), "f_files": cell(nil, hlc(4, "aa"))}},
	}
	for i, op := range steps {
		w.apply(op)
		got := state()
		if want := rebuilt(); got != want {
			t.Fatalf("step %d (%s): incremental %s, rebuild %s", i, op.Op, got, want)
		}
	}
	if got := state(); got != fmt.Sprint([]string{other.Id}, []string{}) {
		t.Errorf("end state = %s", got)
	}
}
