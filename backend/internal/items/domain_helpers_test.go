// @file domain_helpers_test.go
// @description Helpers for the item domain tests: an app with all hooks, item factories, API error assertions, and a from-scratch counter recount.
package items

import (
	"errors"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// world is a test app with the workspace and item hooks, one user and one workspace (with system content).
type world struct {
	t    *testing.T
	app  *tests.TestApp
	user *core.Record
	ws   *core.Record
}

func newWorld(t *testing.T) *world {
	t.Helper()
	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	RegisterHooks(app)
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	return &world{t: t, app: app, user: user, ws: ws}
}

// add saves an item the way the record API would (through the hooks).
func (w *world) add(parent, name, itemType string) *core.Record {
	w.t.Helper()
	rec, err := w.tryAdd(parent, name, itemType)
	if err != nil {
		w.t.Fatalf("add %s %q: %v", itemType, name, err)
	}
	return rec
}

func (w *world) tryAdd(parent, name, itemType string) (*core.Record, error) {
	col, err := w.app.FindCollectionByNameOrId("items")
	if err != nil {
		w.t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("parent", parent)
	rec.Set("name", name)
	rec.Set("type", itemType)
	return rec, w.app.Save(rec)
}

// addFile adds a file of the given size (server-side, so the size is allowed).
func (w *world) addFile(parent, name string, size int) *core.Record {
	w.t.Helper()
	rec, err := w.newFile(parent, name, size)
	if err != nil {
		w.t.Fatal(err)
	}
	return rec
}

func (w *world) tryAddFile(parent, name string, size int) error {
	_, err := w.newFile(parent, name, size)
	return err
}

func (w *world) newFile(parent, name string, size int) (*core.Record, error) {
	col, _ := w.app.FindCollectionByNameOrId("items")
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("parent", parent)
	rec.Set("name", name)
	rec.Set("type", types.TypeFile)
	rec.Set("size", size)
	return rec, w.app.Save(rec)
}

// folder returns the id of a system or other folder by name at the root.
func (w *world) systemID(system string) string {
	w.t.Helper()
	var id string
	err := w.app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND system = {:s}").Bind(dbx.Params{"ws": w.ws.Id, "s": system}).Row(&id)
	if err != nil {
		w.t.Fatalf("system item %s: %v", system, err)
	}
	return id
}

// get reloads an item row.
func (w *world) get(id string) *row {
	w.t.Helper()
	r, err := loadRow(w.app.DB(), id)
	if err != nil {
		w.t.Fatalf("load %s: %v", id, err)
	}
	return r
}

// apiStatus returns the HTTP status of an error, or 0 when err is nil or not an API error.
func apiStatus(err error) int {
	var api *router.ApiError
	if errors.As(err, &api) {
		return api.Status
	}
	return 0
}

func wantStatus(t *testing.T, err error, want int) {
	t.Helper()
	if got := apiStatus(err); got != want {
		t.Fatalf("status = %d (err %v), want %d", got, err, want)
	}
}

// --- recount ---------------------------------------------------------------

type counts struct{ size, native, lazy int64 }

// recount recomputes every live folder's counters from scratch: the oracle for the incremental logic.
// A native item's size is the byte length of its stored document.
func recount(t testing.TB, app core.App, workspace string) map[string]counts {
	t.Helper()
	var rows []struct {
		ID      string `db:"id"`
		Type    string `db:"type"`
		Parent  string `db:"parent"`
		Size    int64  `db:"size"`
		DocSize int64  `db:"docSize"`
	}
	err := app.DB().NewQuery(`SELECT id, type, parent, size, COALESCE(length(CAST(doc AS BLOB)), 0) AS docSize
		FROM items WHERE workspace = {:ws} AND deleted = ''`).Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		t.Fatal(err)
	}
	children := map[string][]int{}
	for i, r := range rows {
		children[r.Parent] = append(children[r.Parent], i)
	}

	out := map[string]counts{}
	var visit func(i int) counts
	visit = func(i int) counts {
		r := rows[i]
		switch {
		case types.IsNative(r.Type):
			return counts{size: r.DocSize, native: 1}
		case r.Type != types.TypeFolder:
			return counts{size: r.Size}
		}
		var c counts
		for _, ci := range children[r.ID] {
			child := visit(ci)
			c.size += child.size
			c.native += child.native
			switch rows[ci].Type {
			case types.TypeFile:
				c.lazy++
			case types.TypeFolder:
				if child.native == 0 {
					c.lazy++
				}
			}
		}
		out[r.ID] = c
		return c
	}
	for _, i := range children[""] {
		visit(i)
	}
	return out
}

// assertCounters compares the stored counters of every live folder with a recount.
func assertCounters(t testing.TB, app core.App, workspace string) {
	t.Helper()
	want := recount(t, app, workspace)
	var got []struct {
		ID          string `db:"id"`
		Name        string `db:"name"`
		Size        int64  `db:"size"`
		NativeCount int64  `db:"nativeCount"`
		LazyCount   int64  `db:"lazyCount"`
	}
	err := app.DB().NewQuery("SELECT id, name, size, nativeCount, lazyCount FROM items WHERE workspace = {:ws} AND deleted = '' AND type = 'folder'").
		Bind(dbx.Params{"ws": workspace}).All(&got)
	if err != nil {
		t.Fatal(err)
	}
	// childCount is checked against a plain COUNT(*) of the live, visible children, and the workspace's rootCount likewise.
	var children []struct {
		ID string `db:"id"`
		N  int64  `db:"n"`
	}
	if err := app.DB().NewQuery(`SELECT f.id AS id, (SELECT COUNT(*) FROM items c WHERE c.parent = f.id AND c.deleted = '' AND c.hidden = 0) AS n
		FROM items f WHERE f.workspace = {:ws} AND f.deleted = '' AND f.type = 'folder' AND f.childCount !=
		(SELECT COUNT(*) FROM items c WHERE c.parent = f.id AND c.deleted = '' AND c.hidden = 0)`).Bind(dbx.Params{"ws": workspace}).All(&children); err != nil {
		t.Fatal(err)
	}
	for _, c := range children {
		t.Errorf("folder %s: stored childCount differs from its %d live children", c.ID, c.N)
	}
	var root struct {
		Stored int64 `db:"stored"`
		Real   int64 `db:"real"`
	}
	if err := app.DB().NewQuery(`SELECT rootCount AS stored, (SELECT COUNT(*) FROM items c WHERE c.workspace = workspaces.id AND c.parent = '' AND c.deleted = '' AND c.hidden = 0) AS real
		FROM workspaces WHERE id = {:ws}`).Bind(dbx.Params{"ws": workspace}).One(&root); err != nil {
		t.Fatal(err)
	}
	if root.Stored != root.Real {
		t.Errorf("rootCount = %d, the workspace root holds %d live items", root.Stored, root.Real)
	}
	bad := 0
	for _, g := range got {
		w := want[g.ID]
		if g.Size != w.size || g.NativeCount != w.native || g.LazyCount != w.lazy {
			t.Errorf("folder %q (%s): stored size/native/lazy = %d/%d/%d, recount = %d/%d/%d",
				g.Name, g.ID, g.Size, g.NativeCount, g.LazyCount, w.size, w.native, w.lazy)
			if bad++; bad > 5 {
				t.Fatal("too many counter mismatches")
			}
		}
	}
}

// newOtherWorkspace creates a second workspace for the same user and returns its id.
func newOtherWorkspace(t *testing.T, w *world) string {
	t.Helper()
	return testutil.CreateWorkspace(t, w.app, w.user, "Other").Id
}

func newItemRecord(col *core.Collection, workspace, name, itemType string) *core.Record {
	rec := core.NewRecord(col)
	rec.Set("workspace", workspace)
	rec.Set("name", name)
	rec.Set("type", itemType)
	return rec
}
