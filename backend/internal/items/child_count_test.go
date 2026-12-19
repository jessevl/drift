// @file child_count_test.go
// @description childCount and rootCount follow create, move and trash by deltas; assertCounters also checks them against a plain count.
package items

import (
	"testing"

	"drift/internal/types"
)

func rootCount(t *testing.T, w *world) int {
	t.Helper()
	var n int
	if err := w.app.DB().NewQuery("SELECT rootCount FROM workspaces WHERE id = {:id}").Bind(map[string]any{"id": w.ws.Id}).Row(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestChildCountFollowsEveryMutation(t *testing.T) {
	w := newWorld(t)
	base := rootCount(t, w) // the system folders already sit at the root
	a := w.add("", "A", types.TypeFolder)
	b := w.add("", "B", types.TypeFolder)
	w.addFile(a.Id, "one.bin", 1)
	f2 := w.addFile(a.Id, "two.bin", 1)
	sub := w.add(a.Id, "Sub", types.TypeFolder)

	if got := w.get(a.Id).ChildCount; got != 3 {
		t.Fatalf("A holds 3 items, childCount = %d", got)
	}
	if got := rootCount(t, w); got != base+2 {
		t.Fatalf("the root holds A and B, rootCount = %d", got)
	}

	if _, err := Move(w.app, "", []string{f2.Id}, b.Id, ConflictError); err != nil {
		t.Fatal(err)
	}
	if w.get(a.Id).ChildCount != 2 || w.get(b.Id).ChildCount != 1 {
		t.Errorf("after a move A/B = %d/%d, want 2/1", w.get(a.Id).ChildCount, w.get(b.Id).ChildCount)
	}

	if _, err := Move(w.app, "", []string{sub.Id}, "", ConflictError); err != nil {
		t.Fatal(err)
	}
	if rootCount(t, w) != base+3 || w.get(a.Id).ChildCount != 1 {
		t.Errorf("moving to the root: rootCount = %d, A = %d, want base+3 and 1", rootCount(t, w), w.get(a.Id).ChildCount)
	}

	if _, err := SoftDelete(w.app, a.Id); err != nil {
		t.Fatal(err)
	}
	if rootCount(t, w) != base+2 {
		t.Errorf("trashing A: rootCount = %d, want base+2", rootCount(t, w))
	}
	if got := w.get(a.Id).ChildCount; got != 1 {
		t.Errorf("a trashed folder keeps its children: childCount = %d, want 1", got)
	}
	assertCounters(t, w.app, w.ws.Id)
}
