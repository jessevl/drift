// @file counters_test.go
// @description Counter tests: a seeded random sequence of 2,000 operations must leave the incremental counters equal to a from-scratch recount.
package items

import (
	"fmt"
	"math/rand"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// randomOps drives the tree with a reproducible mix of operations, tolerating the API errors that random choices
// legitimately cause (cycles, vanished items), and fails on anything else.
type randomOps struct {
	t   *testing.T
	w   *world
	rnd *rand.Rand
	log []string
}

func (o *randomOps) live(filter string) []row {
	var rows []row
	err := o.w.app.DB().NewQuery("SELECT " + rowColumns + " FROM items WHERE workspace = {:ws} AND deleted = '' AND system = '' " + filter + " ORDER BY id").
		Bind(dbx.Params{"ws": o.w.ws.Id}).All(&rows)
	if err != nil {
		o.t.Fatal(err)
	}
	return rows
}

// folderTarget picks a random live folder (at most `depth` levels deep) or the root.
func (o *randomOps) folderTarget(maxDepth int) string {
	folders := o.live("AND type = 'folder'")
	var ok []string
	for _, f := range folders {
		if len(ancestorsOf(f.Path)) < maxDepth {
			ok = append(ok, f.ID)
		}
	}
	// System folders are valid targets too: put them in the mix.
	for _, sys := range []string{SystemPages, SystemTasks, SystemWhiteboards} {
		ok = append(ok, o.w.systemID(sys))
	}
	ok = append(ok, "")
	return ok[o.rnd.Intn(len(ok))]
}

func (o *randomOps) pick(filter string) *row {
	rows := o.live(filter)
	if len(rows) == 0 {
		return nil
	}
	r := rows[o.rnd.Intn(len(rows))]
	return &r
}

func (o *randomOps) tolerate(op string, err error) {
	if err == nil {
		return
	}
	if s := apiStatus(err); s == 400 || s == 404 || s == 409 {
		return
	}
	o.t.Fatalf("op %d (%s): unexpected error: %v\nlast ops: %v", len(o.log), op, err, o.log[max(0, len(o.log)-5):])
}

func (o *randomOps) step() {
	choice := o.rnd.Intn(100)
	switch {
	case choice < 35: // create
		parent := o.folderTarget(3)
		kind := []string{types.TypeFolder, types.TypePage, types.TypeFile, types.TypeTasks, types.TypeWhiteboard, types.TypePage}[o.rnd.Intn(6)]
		o.log = append(o.log, "create "+kind)
		var err error
		if kind == types.TypeFile {
			err = o.w.tryAddFile(parent, fmt.Sprintf("f%d.bin", o.rnd.Intn(30)), o.rnd.Intn(5000))
		} else {
			_, err = o.w.tryAdd(parent, fmt.Sprintf("%s%d", kind, o.rnd.Intn(30)), kind)
		}
		o.tolerate("create", err)
	case choice < 60: // move
		items := o.live("")
		if len(items) == 0 {
			return
		}
		n := 1 + o.rnd.Intn(2)
		var ids []string
		for i := 0; i < n; i++ {
			ids = append(ids, items[o.rnd.Intn(len(items))].ID)
		}
		o.log = append(o.log, "move")
		_, err := Move(o.w.app, "", dedupe(ids), o.folderTarget(3), ConflictSuffix)
		o.tolerate("move", err)
	case choice < 72: // delete
		if r := o.pick(""); r != nil {
			o.log = append(o.log, "delete")
			_, err := SoftDelete(o.w.app, r.ID)
			o.tolerate("delete", err)
		}
	case choice < 82: // restore
		var roots []string
		err := o.w.app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND deleted != '' AND deletedRoot = id").Bind(dbx.Params{"ws": o.w.ws.Id}).Column(&roots)
		if err != nil {
			o.t.Fatal(err)
		}
		if len(roots) > 0 {
			o.log = append(o.log, "restore")
			_, err := Restore(o.w.app, roots[o.rnd.Intn(len(roots))])
			o.tolerate("restore", err)
		}
	case choice < 95: // edit a document
		if r := o.pick("AND type IN ('page','tasks','whiteboard')"); r != nil {
			rec, err := o.w.app.FindRecordById("items", r.ID)
			if err != nil {
				o.t.Fatal(err)
			}
			o.log = append(o.log, "edit")
			text := fmt.Sprintf("%0*d", o.rnd.Intn(200), o.rnd.Intn(1000))
			switch r.Type {
			case types.TypePage:
				rec.Set("doc", fmt.Sprintf(`{"b":{"type":"Paragraph","value":[{"children":[{"text":%q}]}],"meta":{"order":0}}}`, text))
			case types.TypeTasks:
				rec.Set("doc", fmt.Sprintf(`{"sections":[{"name":%q}],"viewSettings":{}}`, text))
			default:
				rec.Set("doc", fmt.Sprintf(`{"elements":{"t":{"id":"t","type":"text","text":%q}},"appState":{},"files":{}}`, text))
			}
			o.tolerate("edit", o.w.app.Save(rec))
		}
	case choice < 98: // promote a page
		if r := o.pick("AND type = 'page'"); r != nil {
			o.log = append(o.log, "promote")
			_, _, err := Promote(o.w.app, "", r.ID, ConflictSuffix)
			o.tolerate("promote", err)
		}
	default: // demote a page folder
		if r := o.pick("AND type = 'folder' AND `index` != ''"); r != nil {
			o.log = append(o.log, "demote")
			_, err := Demote(o.w.app, r.ID, ConflictSuffix)
			o.tolerate("demote", err)
		}
	}
}

func dedupe(ids []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

func TestIncrementalCountersMatchRecount(t *testing.T) {
	w := newWorld(t)
	ops := &randomOps{t: t, w: w, rnd: rand.New(rand.NewSource(20261009))}

	// A 3-level starting tree, with a file in every folder.
	a := w.add("", "A", types.TypeFolder)
	b := w.add(a.Id, "B", types.TypeFolder)
	c := w.add(b.Id, "C", types.TypeFolder)
	for _, f := range []string{a.Id, b.Id, c.Id} {
		w.addFile(f, "seed.bin", 100)
		w.add(f, "seed.dpage", types.TypePage)
	}
	assertCounters(t, w.app, w.ws.Id)

	const total = 2000
	for i := 1; i <= total; i++ {
		ops.step()
		if i%200 == 0 {
			assertCounters(t, w.app, w.ws.Id)
			if t.Failed() {
				t.Fatalf("counters diverged within operations %d-%d", i-199, i)
			}
		}
	}

	// Sanity: the run exercised the tree rather than failing every operation.
	var live, trashed int
	_ = w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND deleted = ''").Bind(dbx.Params{"ws": w.ws.Id}).Row(&live)
	_ = w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND deleted != ''").Bind(dbx.Params{"ws": w.ws.Id}).Row(&trashed)
	t.Logf("after %d operations: %d live items, %d in the trash", total, live, trashed)
	if live < 40 || trashed < 5 {
		t.Fatalf("the random run barely changed the tree (%d live, %d trashed)", live, trashed)
	}
}

// Files get their size server-side in these tests; check the oracle itself with a hand-computed tree.
func TestRecountMatchesAHandComputedTree(t *testing.T) {
	w := newWorld(t)
	docs := w.add("", "Docs", types.TypeFolder)
	empty := w.add(docs.Id, "Empty", types.TypeFolder)
	pics := w.add(docs.Id, "Pics", types.TypeFolder)
	w.addFile(pics.Id, "a.png", 300)
	w.addFile(pics.Id, "b.png", 700)
	page := w.add(docs.Id, "Note.dpage", types.TypePage)
	page.Set("doc", `{"b":{"type":"Paragraph","value":[],"meta":{"order":0}}}`)
	if err := w.app.Save(page); err != nil {
		t.Fatal(err)
	}
	docSize := int64(w.get(page.Id).Size)

	d, p, e := w.get(docs.Id), w.get(pics.Id), w.get(empty.Id)
	if p.Size != 1000 || p.NativeCount != 0 || p.LazyCount != 2 {
		t.Errorf("Pics = %+v", p)
	}
	if e.Size != 0 || e.NativeCount != 0 || e.LazyCount != 0 {
		t.Errorf("Empty = %+v", e)
	}
	// Docs holds: Empty (lazy folder), Pics (lazy folder), Note.dpage (native, not lazy).
	if d.Size != 1000+docSize || d.NativeCount != 1 || d.LazyCount != 2 {
		t.Errorf("Docs = %+v (page doc %d bytes)", d, docSize)
	}
	assertCounters(t, w.app, w.ws.Id)
}
