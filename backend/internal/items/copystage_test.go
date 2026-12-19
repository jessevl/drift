// @file copystage_test.go
// @description Tests of the staged copy: the copy is invisible until the last transaction, lands with the same names and counters as a plain copy, and a failure leaves nothing behind.
package items

import (
	"fmt"
	"net/url"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// stagedTree builds Src/{a.dpage, b.dpage, Sub/{c.dpage, d.bin}} plus a second folder to copy into.
func stagedTree(t *testing.T, w *world) (src, dstFolder string) {
	t.Helper()
	root := w.add("", "Src", types.TypeFolder)
	w.add(root.Id, "a.dpage", types.TypePage)
	w.add(root.Id, "b.dpage", types.TypePage)
	sub := w.add(root.Id, "Sub", types.TypeFolder)
	w.add(sub.Id, "c.dpage", types.TypePage)
	w.addFile(sub.Id, "d.bin", 300)
	dst := w.add("", "Dst", types.TypeFolder)
	return root.Id, dst.Id
}

func mustParams(t *testing.T, workspace, parent string) ListParams {
	t.Helper()
	p, err := ParseListParams(url.Values{})
	if err != nil {
		t.Fatal(err)
	}
	p.Workspace, p.Parent = workspace, parent
	return p
}

func TestStagedCopyIsInvisibleUntilTheEndAndMatchesAPlainCopy(t *testing.T) {
	w := newWorld(t)
	src, dst := stagedTree(t, w)
	was := copyChunkItems
	copyChunkItems = 2 // six items in three chunks
	defer func() { copyChunkItems, afterStagedChunk = was, nil }()

	chunks := 0
	afterStagedChunk = func(n int) error {
		chunks++
		// Nothing about the copy shows while it is staged: not in the target, the counters, the trash or the search.
		page, err := ListChildren(w.app, mustParams(t, w.ws.Id, dst))
		if err != nil || len(page.Items) != 0 {
			t.Errorf("after chunk %d the target lists %v (%v)", n, page.Items, err)
		}
		trash, err := ListTrash(w.app, w.ws.Id, "", "", "")
		if err != nil || len(trash.Items) != 0 {
			t.Errorf("after chunk %d the trash lists %d items (%v)", n, len(trash.Items), err)
		}
		if purged, err := EmptyTrash(w.app, w.ws.Id); err != nil || purged != 0 {
			t.Errorf("emptying the trash touched the staged copy: %d, %v", purged, err)
		}
		assertCounters(t, w.app, w.ws.Id)
		return nil
	}
	created, err := copyStaged(w.app, "", []string{src}, dst, nil)
	if err != nil || len(created) != 1 {
		t.Fatalf("staged copy: %v %v", created, err)
	}
	if chunks < 2 {
		t.Errorf("the copy ran in %d chunks", chunks)
	}

	// The copy sits in the target with the structure of the source, nothing hidden or trashed, counters right.
	copied := w.get(created[0])
	if copied.Parent != dst || copied.Name != "Src" || copied.Deleted != "" || copied.Hidden {
		t.Errorf("copied root = %+v", copied)
	}
	var below int
	if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND deleted = '' AND path >= {:p} AND path < {:e}").
		Bind(dbx.Params{"ws": w.ws.Id, "p": copied.childPath(), "e": prefixEnd(copied.childPath())}).Row(&below); err != nil || below != 5 {
		t.Errorf("%d live items below the copy (%v)", below, err)
	}
	if n := count(t, w, "items", "workspace = {:ws} AND deleted != ''", dbx.Params{"ws": w.ws.Id}); n != 0 {
		t.Errorf("%d trashed rows left over", n)
	}
	assertCounters(t, w.app, w.ws.Id)

	afterStagedChunk = nil
	// A second copy into the same folder gets the " (2)" suffix at the end.
	again, err := copyStaged(w.app, "", []string{src}, dst, nil)
	if err != nil || w.get(again[0]).Name != "Src (2)" {
		t.Errorf("second copy: %v %v", again, err)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestStagedCopyThatFailsLeavesNothingBehind(t *testing.T) {
	w := newWorld(t)
	src, dst := stagedTree(t, w)
	was := copyChunkItems
	copyChunkItems = 2
	defer func() { copyChunkItems, afterStagedChunk = was, nil }()
	before := count(t, w, "items", "workspace = {:ws}", dbx.Params{"ws": w.ws.Id})

	afterStagedChunk = func(n int) error {
		if n == 1 {
			return fmt.Errorf("the disk is full")
		}
		return nil
	}
	if _, err := copyStaged(w.app, "", []string{src}, dst, nil); err == nil {
		t.Fatal("the copy should fail")
	}
	if after := count(t, w, "items", "workspace = {:ws}", dbx.Params{"ws": w.ws.Id}); after != before {
		t.Errorf("%d items before, %d after a failed copy", before, after)
	}
	assertCounters(t, w.app, w.ws.Id)
}
