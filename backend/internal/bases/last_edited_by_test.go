// @file last_edited_by_test.go
// @description Tests that a row batch makes its actor the last editor of the base item.
package bases_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
)

func TestBatchRecordsTheEditorOfTheBase(t *testing.T) {
	w := newWorld(t)
	w.apply(bases.Op{Op: "create", ID: "bbbbbbbbbbbb001", Cells: map[string]bases.CellIn{"f_name": cell("a", hlc(1, "aa"))}})
	var got string
	if err := w.s.App.DB().NewQuery("SELECT COALESCE(lastEditedBy, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": w.base.Id}).Row(&got); err != nil {
		t.Fatal(err)
	}
	if got != w.user.Id {
		t.Errorf("lastEditedBy = %q, want %q", got, w.user.Id)
	}
}
