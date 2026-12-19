// @file child_count_stage_test.go
// @description childCount and rootCount with the staged copy (hidden staging changes nothing, the move into place adds one child, a failed copy none) and with restore.
package items

import (
	"fmt"
	"testing"
)

func TestStagedCopyAddsExactlyOneChildAndAFailedOneNone(t *testing.T) {
	w := newWorld(t)
	src, dst := stagedTree(t, w)
	was := copyChunkItems
	copyChunkItems = 2
	defer func() { copyChunkItems, afterStagedChunk = was, nil }()

	rootBefore, dstBefore := rootCount(t, w), w.get(dst).ChildCount
	// Staged rows are hidden trash roots: no chunk moves any counter.
	afterStagedChunk = func(n int) error {
		if rootCount(t, w) != rootBefore || w.get(dst).ChildCount != dstBefore {
			t.Errorf("chunk %d changed the counters", n)
		}
		return nil
	}
	if _, err := copyStaged(w.app, "", []string{src}, dst, nil); err != nil {
		t.Fatal(err)
	}
	afterStagedChunk = nil
	if got := w.get(dst).ChildCount; got != dstBefore+1 {
		t.Errorf("target childCount = %d, want %d", got, dstBefore+1)
	}
	if rootCount(t, w) != rootBefore {
		t.Errorf("a copy into a folder moved rootCount")
	}
	// Into the workspace root: rootCount grows by one.
	if _, err := copyStaged(w.app, "", []string{src}, "", nil); err != nil {
		t.Fatal(err)
	}
	if rootCount(t, w) != rootBefore+1 {
		t.Errorf("rootCount = %d, want %d", rootCount(t, w), rootBefore+1)
	}
	assertCounters(t, w.app, w.ws.Id)

	// A copy that fails part way leaves every counter as it was.
	rootBefore, dstBefore = rootCount(t, w), w.get(dst).ChildCount
	afterStagedChunk = func(n int) error { return fmt.Errorf("boom") }
	if _, err := copyStaged(w.app, "", []string{src}, dst, nil); err == nil {
		t.Fatal("the copy should fail")
	}
	afterStagedChunk = nil
	if rootCount(t, w) != rootBefore || w.get(dst).ChildCount != dstBefore {
		t.Errorf("a failed copy changed the counters")
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestRestoreAndMoveKeepChildCountsWithNameKeys(t *testing.T) {
	w := newWorld(t)
	base := rootCount(t, w)
	a := w.add("", "A", "folder")
	f := w.addFile(a.Id, "one.bin", 1)
	if _, err := SoftDelete(w.app, f.Id); err != nil {
		t.Fatal(err)
	}
	if w.get(a.Id).ChildCount != 0 {
		t.Fatalf("trashing the only child: childCount = %d", w.get(a.Id).ChildCount)
	}
	if _, err := Restore(w.app, f.Id); err != nil {
		t.Fatal(err)
	}
	if w.get(a.Id).ChildCount != 1 {
		t.Errorf("restore: childCount = %d, want 1", w.get(a.Id).ChildCount)
	}
	// Trash and restore a root item: rootCount follows.
	if _, err := SoftDelete(w.app, a.Id); err != nil {
		t.Fatal(err)
	}
	if rootCount(t, w) != base {
		t.Errorf("trashed root: rootCount = %d, want %d", rootCount(t, w), base)
	}
	if _, err := Restore(w.app, a.Id); err != nil {
		t.Fatal(err)
	}
	if rootCount(t, w) != base+1 {
		t.Errorf("restored root: rootCount = %d, want %d", rootCount(t, w), base+1)
	}
	assertCounters(t, w.app, w.ws.Id)
}
