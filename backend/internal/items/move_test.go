// @file move_test.go
// @description Tests moving: conflicts, cycles, overlap, no-ops, and a 10,000-item subtree whose paths must all be rewritten correctly in one statement.
package items

import (
	"context"
	"database/sql"
	"fmt"
	"math/rand"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// seedBulk inserts n items under the folder `root` with plain SQL (fast), then repairs the counters from a recount.
// It returns the number of folders created.
func seedBulk(t *testing.T, w *world, root *row, n int) int {
	t.Helper()
	rnd := rand.New(rand.NewSource(7))
	type folder struct{ id, childPath string }
	folders := []folder{{root.ID, root.childPath()}}

	tx := w.app.NonconcurrentDB().(*dbx.DB)
	if _, err := tx.NewQuery("BEGIN").Execute(); err != nil {
		t.Fatal(err)
	}
	insert := func(id, parent, path, name, typ string) {
		_, err := tx.NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, created, updated, size)
			VALUES ({:id}, {:ws}, {:type}, {:parent}, {:name}, {:path}, '2026-01-01 00:00:00.000Z', '2026-01-01 00:00:00.000Z', {:size})`).
			Bind(dbx.Params{"id": id, "ws": w.ws.Id, "type": typ, "parent": parent, "name": name, "path": path, "size": rnd.Intn(1000)}).Execute()
		if err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < n; i++ {
		p := folders[rnd.Intn(len(folders))]
		id := fmt.Sprintf("bulk%011d", i)
		switch {
		case i%9 == 0:
			insert(id, p.id, p.childPath, fmt.Sprintf("dir %d", i), types.TypeFolder)
			folders = append(folders, folder{id, p.childPath + id + "/"})
		case i%5 == 0:
			insert(id, p.id, p.childPath, fmt.Sprintf("note %d.dpage", i), types.TypePage)
		default:
			insert(id, p.id, p.childPath, fmt.Sprintf("file %d.bin", i), types.TypeFile)
		}
	}
	if _, err := tx.NewQuery("COMMIT").Execute(); err != nil {
		t.Fatal(err)
	}

	// Natives need a doc for the size oracle; give pages an empty one, then repair every counter.
	if _, err := w.app.DB().NewQuery(`UPDATE items SET doc = '{}', size = 2 WHERE workspace = {:ws} AND type = 'page' AND id LIKE 'bulk%'`).Bind(dbx.Params{"ws": w.ws.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	applyRecount(t, w)
	return len(folders)
}

// applyRecount overwrites the stored counters with the recount (test setup after bulk inserts).
func applyRecount(t *testing.T, w *world) {
	t.Helper()
	if _, err := Recount(w.app, w.ws.Id); err != nil {
		t.Fatal(err)
	}
}

// expectedPath derives an item's path from the parent pointers alone.
func expectedPath(parents map[string]string, id string) string {
	var chain []string
	for p := parents[id]; p != ""; p = parents[p] {
		chain = append([]string{p}, chain...)
	}
	return "/" + strings.Join(chain, "/") + map[bool]string{true: "/", false: ""}[len(chain) > 0]
}

func TestMoveRewritesEveryPathOfALargeSubtree(t *testing.T) {
	w := newWorld(t)
	root := w.add("", "Big", types.TypeFolder)
	dest := w.add("", "Dest", types.TypeFolder)
	inner := w.add(dest.Id, "Inner", types.TypeFolder)
	folders := seedBulk(t, w, w.get(root.Id), 10_000)
	assertCounters(t, w.app, w.ws.Id)

	var statements []string
	db := w.app.NonconcurrentDB().(*dbx.DB)
	db.ExecLogFunc = func(_ context.Context, _ time.Duration, sql string, _ sql.Result, _ error) {
		if strings.Contains(sql, "SET path") {
			statements = append(statements, sql)
		}
	}
	defer func() { db.ExecLogFunc = nil }()

	if _, err := Move(w.app, "", []string{root.Id}, inner.Id, ConflictError); err != nil {
		t.Fatal(err)
	}
	db.ExecLogFunc = nil

	// Property: every path equals the one derived from parent pointers.
	var rows []struct {
		ID     string `db:"id"`
		Parent string `db:"parent"`
		Path   string `db:"path"`
	}
	if err := w.app.DB().NewQuery("SELECT id, parent, path FROM items WHERE workspace = {:ws}").Bind(dbx.Params{"ws": w.ws.Id}).All(&rows); err != nil {
		t.Fatal(err)
	}
	parents := make(map[string]string, len(rows))
	for _, r := range rows {
		parents[r.ID] = r.Parent
	}
	moved, wrong := 0, 0
	for _, r := range rows {
		if want := expectedPath(parents, r.ID); r.Path != want {
			if wrong++; wrong <= 3 {
				t.Errorf("item %s: path %q, want %q", r.ID, r.Path, want)
			}
		}
		if strings.HasPrefix(r.Path, "/"+dest.Id+"/"+inner.Id+"/"+root.Id+"/") {
			moved++
		}
	}
	if wrong > 0 {
		t.Fatalf("%d of %d paths are wrong", wrong, len(rows))
	}
	if moved < 10_000-folders {
		t.Errorf("only %d descendants sit under the moved folder", moved)
	}

	assertCounters(t, w.app, w.ws.Id)
	if got := w.get(dest.Id); got.Size != w.get(root.Id).Size || got.NativeCount != w.get(root.Id).NativeCount {
		t.Errorf("Dest = %+v after moving Big (%+v) into it", got, w.get(root.Id))
	}

	if len(statements) != 1 {
		t.Errorf("descendant paths were rewritten with %d statements, want 1: %v", len(statements), statements)
	}
}

func TestMoveRules(t *testing.T) {
	w := newWorld(t)
	a := w.add("", "A", types.TypeFolder)
	b := w.add(a.Id, "B", types.TypeFolder)
	c := w.add(b.Id, "C", types.TypeFolder)
	file := w.addFile("", "x.txt", 3)
	target := w.add("", "Target", types.TypeFolder)
	w.addFile(target.Id, "x.txt", 9)

	move := func(ids []string, to string, mode Conflict) error {
		_, err := Move(w.app, "", ids, to, mode)
		return err
	}

	t.Run("a folder cannot move into itself or its subtree", func(t *testing.T) {
		wantStatus(t, move([]string{a.Id}, a.Id, ConflictError), http.StatusBadRequest)
		wantStatus(t, move([]string{a.Id}, c.Id, ConflictError), http.StatusBadRequest)
		wantStatus(t, move([]string{b.Id}, c.Id, ConflictError), http.StatusBadRequest)
	})
	t.Run("selection with an item and its parent", func(t *testing.T) {
		wantStatus(t, move([]string{a.Id, c.Id}, target.Id, ConflictError), http.StatusBadRequest)
	})
	t.Run("bad requests", func(t *testing.T) {
		wantStatus(t, move(nil, target.Id, ConflictError), http.StatusBadRequest)
		wantStatus(t, move([]string{file.Id, file.Id}, target.Id, ConflictError), http.StatusBadRequest)
		wantStatus(t, move([]string{"nope"}, target.Id, ConflictError), http.StatusNotFound)
		wantStatus(t, move([]string{file.Id}, "nope", ConflictError), http.StatusNotFound)
		wantStatus(t, move([]string{file.Id}, file.Id, ConflictError), http.StatusBadRequest) // target is not a folder
	})
	t.Run("conflict=error is a 409 and changes nothing", func(t *testing.T) {
		err := move([]string{file.Id}, target.Id, ConflictError)
		wantStatus(t, err, http.StatusConflict)
		if !strings.Contains(err.Error(), "x.txt") {
			t.Errorf("the 409 should name the clash: %v", err)
		}
		if w.get(file.Id).Parent != "" {
			t.Error("the item moved despite the conflict")
		}
	})
	t.Run("conflict=suffix renames", func(t *testing.T) {
		if err := move([]string{file.Id}, target.Id, ConflictSuffix); err != nil {
			t.Fatal(err)
		}
		if got := w.get(file.Id); got.Parent != target.Id || got.Name != "x (2).txt" {
			t.Errorf("got parent %q name %q", got.Parent, got.Name)
		}
	})
	t.Run("two moved items with the same name do not clash with each other", func(t *testing.T) {
		d1 := w.add("", "same", types.TypeFolder)
		inner := w.add(w.add("", "Elsewhere", types.TypeFolder).Id, "same", types.TypeFolder)
		dest := w.add("", "Dest2", types.TypeFolder)
		if _, err := Move(w.app, "", []string{d1.Id, inner.Id}, dest.Id, ConflictSuffix); err != nil {
			t.Fatal(err)
		}
		names := []string{w.get(d1.Id).Name, w.get(inner.Id).Name}
		if names[0] == names[1] {
			t.Errorf("both are named %q", names[0])
		}
		if _, err := Move(w.app, "", []string{w.add("", "same", types.TypeFolder).Id}, dest.Id, ConflictError); apiStatus(err) != http.StatusConflict {
			t.Errorf("expected a 409, got %v", err)
		}
	})
	t.Run("moving to the root and into the current folder", func(t *testing.T) {
		if err := move([]string{c.Id}, "root", ConflictError); err != nil {
			t.Fatal(err)
		}
		if got := w.get(c.Id); got.Parent != "" || got.Path != "/" {
			t.Errorf("C = %+v", got)
		}
		if err := move([]string{c.Id}, "", ConflictError); err != nil { // already there: no-op
			t.Fatal(err)
		}
	})
	assertCounters(t, w.app, w.ws.Id)
}

func TestMoveRejectsItemsOfAnotherWorkspace(t *testing.T) {
	w := newWorld(t)
	file := w.addFile("", "x.txt", 1)
	otherID := newOtherWorkspace(t, w)
	var otherFolder string
	_ = w.app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND system = 'pages'").Bind(dbx.Params{"ws": otherID}).Row(&otherFolder)
	_, err := Move(w.app, "", []string{file.Id}, otherFolder, ConflictError)
	wantStatus(t, err, http.StatusNotFound)
}

func TestMoveReplaceNamesAndDryRun(t *testing.T) {
	w := newWorld(t)
	dest := w.add("", "Dest", types.TypeFolder)
	from := w.add("", "From", types.TypeFolder)
	old := w.add(dest.Id, "Renders", types.TypeFolder)
	mover := w.add(from.Id, "Renders", types.TypeFolder)
	other := w.add(from.Id, "Plain", types.TypeFolder)

	t.Run("a dry run names the clashing items and changes nothing", func(t *testing.T) {
		res, err := MoveWith(w.app, "", []string{mover.Id, other.Id}, dest.Id, MoveOptions{Mode: ConflictError, DryRun: true})
		if err != nil {
			t.Fatal(err)
		}
		if len(res.Clashes) != 1 || res.Clashes[0] != mover.Id {
			t.Errorf("clashes = %v", res.Clashes)
		}
		if w.get(mover.Id).Parent != from.Id {
			t.Error("a dry run moved the item")
		}
	})
	t.Run("keep both suffixes, and Undo can restore the old name", func(t *testing.T) {
		if _, err := MoveWith(w.app, "", []string{mover.Id}, dest.Id, MoveOptions{Mode: ConflictSuffix}); err != nil {
			t.Fatal(err)
		}
		if got := w.get(mover.Id).Name; got != "Renders (2)" {
			t.Fatalf("name = %q", got)
		}
		if _, err := MoveWith(w.app, "", []string{mover.Id}, from.Id, MoveOptions{Mode: ConflictSuffix, Names: map[string]string{mover.Id: "Renders"}}); err != nil {
			t.Fatal(err)
		}
		if r := w.get(mover.Id); r.Name != "Renders" || r.Parent != from.Id {
			t.Errorf("after undo: %q in %q", r.Name, r.Parent)
		}
	})
	t.Run("replace trashes the clashing item and reports it", func(t *testing.T) {
		res, err := MoveWith(w.app, "", []string{mover.Id}, dest.Id, MoveOptions{Mode: ConflictReplace})
		if err != nil {
			t.Fatal(err)
		}
		if len(res.Replaced) != 1 || res.Replaced[0] != old.Id {
			t.Fatalf("replaced = %v", res.Replaced)
		}
		if w.get(old.Id).Deleted == "" {
			t.Error("the replaced item is not in the trash")
		}
		if got := w.get(mover.Id).Name; got != "Renders" {
			t.Errorf("name = %q, want it kept", got)
		}
		// Undo: move back under its own name, then restore the replaced item.
		if _, err := MoveWith(w.app, "", []string{mover.Id}, from.Id, MoveOptions{Mode: ConflictSuffix, Names: map[string]string{mover.Id: "Renders"}}); err != nil {
			t.Fatal(err)
		}
		if _, err := Restore(w.app, old.Id); err != nil {
			t.Fatal(err)
		}
		if r := w.get(old.Id); r.Name != "Renders" || r.Parent != dest.Id || r.Deleted != "" {
			t.Errorf("restored item: %q in %q deleted %q", r.Name, r.Parent, r.Deleted)
		}
	})
	t.Run("an item cannot replace the folder it sits in", func(t *testing.T) {
		outer := w.add("", "Same", types.TypeFolder)
		inner := w.add(outer.Id, "Same", types.TypeFolder)
		_, err := MoveWith(w.app, "", []string{inner.Id}, "root", MoveOptions{Mode: ConflictReplace})
		wantStatus(t, err, http.StatusBadRequest)
	})
}
