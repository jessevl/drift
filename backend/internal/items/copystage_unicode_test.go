// @file copystage_unicode_test.go
// @description Tests that a staged copy into a folder holding a Unicode-case-equal name lands with " (2)" and its name key set.
package items

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

func TestStagedCopyResolvesUnicodeNameClashes(t *testing.T) {
	w := newWorld(t)
	root := w.add("", "Straße", types.TypeFolder)
	w.add(root.Id, "a.dpage", types.TypePage)
	w.add(root.Id, "b.dpage", types.TypePage)
	dst := w.add("", "Dst", types.TypeFolder)
	w.add(dst.Id, "STRASSE", types.TypeFolder)
	was := copyChunkItems
	copyChunkItems = 1
	defer func() { copyChunkItems = was }()

	created, err := copyStaged(w.app, "", []string{root.Id}, dst.Id, nil)
	if err != nil || len(created) != 1 {
		t.Fatalf("staged copy: %v %v", created, err)
	}
	if got := w.get(created[0]).Name; got != "Straße (2)" {
		t.Errorf("copied root = %q, want %q", got, "Straße (2)")
	}
	var key string
	if err := w.app.DB().NewQuery("SELECT nameKey FROM items WHERE id = {:id}").Bind(dbx.Params{"id": created[0]}).Row(&key); err != nil || key != "strasse (2)" {
		t.Errorf("nameKey = %q (%v)", key, err)
	}
}
