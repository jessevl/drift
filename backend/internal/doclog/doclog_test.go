// @file doclog_test.go
// @description Tests page history storage and triggers on a temporary PocketBase app with a fake clock: idle, long-session, leave and manual snapshots, attribution, duplicate skipping, blob sharing, asset survival and the editing-session activity rows.
package doclog_test

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/doclog"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type world struct {
	t      *testing.T
	app    *tests.TestApp
	tr     *doclog.Tracker
	store  *blobs.Store
	ws     *core.Record
	mila   *core.Record
	jo     *core.Record
	clock  time.Time
	queued []string // "item:kind" in the order the tracker asked for a job
}

func newWorld(t *testing.T) *world {
	w := &world{t: t, clock: time.Date(2026, 3, 2, 9, 0, 0, 0, time.UTC)}
	w.app = testutil.NewAppFactory(func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		w.store = blobs.NewStore(app)
		w.tr = doclog.New(app, w.store)
	})(t)
	w.tr.Now = func() time.Time { return w.clock }
	w.store.Now = w.tr.Now
	w.tr.Enqueue = func(_ core.App, _, item, kind string) { w.queued = append(w.queued, item+":"+kind) }
	w.mila = testutil.CreateUser(t, w.app, "mila@example.com")
	w.jo = testutil.CreateUser(t, w.app, "jo@example.com")
	w.ws = testutil.CreateWorkspace(t, w.app, w.mila, "Team")
	return w
}

func (w *world) page(name string) *core.Record {
	return testutil.CreateItem(w.t, w.app, w.ws, "", name, "page")
}

// edit saves a document as the user, like a patch would.
func (w *world) edit(item *core.Record, user *core.Record, doc string) {
	w.t.Helper()
	rec, err := w.app.FindRecordById("items", item.Id)
	if err != nil {
		w.t.Fatal(err)
	}
	rec.Set("doc", doc)
	rec.Set("updatedBy", user.Id)
	if err := w.app.Save(rec); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) advance(d time.Duration) { w.clock = w.clock.Add(d) }

func (w *world) snapshot(item *core.Record, kind string) {
	w.t.Helper()
	if err := w.tr.Snapshot(context.Background(), item.Id, kind); err != nil {
		w.t.Fatal(err)
	}
}

type versionRow struct {
	ID        string `db:"id"`
	Kind      string `db:"kind"`
	CreatedBy string `db:"createdBy"`
	Editors   string `db:"editors"`
	Hash      string `db:"hash"`
	Blob      string `db:"blob"`
	Label     string `db:"label"`
}

func (w *world) versions(item *core.Record) []versionRow {
	w.t.Helper()
	var rows []versionRow
	err := w.app.DB().NewQuery(`SELECT id, kind, COALESCE(createdBy, '') AS createdBy, COALESCE(editors, '') AS editors, hash, blob, COALESCE(label, '') AS label
		FROM doc_versions WHERE item = {:i} ORDER BY created, rowid`).Bind(dbx.Params{"i": item.Id}).All(&rows)
	if err != nil {
		w.t.Fatal(err)
	}
	return rows
}

func block(id, text string) string {
	return fmt.Sprintf(`{"id":%q,"type":"Paragraph","meta":{"order":0,"depth":0},"value":[{"id":"e%s","type":"paragraph","children":[{"text":%q}],"props":{}}]}`, id, id, text)
}

func doc(parts ...string) string { return "{" + strings.Join(parts, ",") + "}" }

func blockEntry(id, text string) string { return fmt.Sprintf("%q:%s", id, block(id, text)) }

func TestIdleSnapshotAttributesBothEditorsAndSkipsDuplicates(t *testing.T) {
	w := newWorld(t)
	page := w.page("Budget")
	w.edit(page, w.mila, doc(blockEntry("a", "first")))
	w.advance(time.Minute)
	w.edit(page, w.jo, doc(blockEntry("a", "first"), blockEntry("b", "second")))

	w.advance(4 * time.Minute)
	w.tr.Sweep()
	if len(w.queued) != 0 {
		t.Fatalf("not idle yet, queued %v", w.queued)
	}
	w.advance(2 * time.Minute)
	w.tr.Sweep()
	if len(w.queued) != 1 || w.queued[0] != page.Id+":auto" {
		t.Fatalf("idle sweep should queue one snapshot, got %v", w.queued)
	}
	w.tr.Sweep() // already queued: no second job
	if len(w.queued) != 1 {
		t.Fatalf("sweep queued twice: %v", w.queued)
	}
	w.snapshot(page, "auto")

	got := w.versions(page)
	if len(got) != 1 {
		t.Fatalf("want 1 snapshot, got %d: %+v", len(got), got)
	}
	if got[0].CreatedBy != w.jo.Id || !strings.Contains(got[0].Editors, w.mila.Id) || !strings.Contains(got[0].Editors, w.jo.Id) {
		t.Errorf("attribution wrong: %+v", got[0])
	}

	// Nothing changed: the next window produces no snapshot.
	w.advance(time.Hour)
	w.snapshot(page, "auto")
	if n := len(w.versions(page)); n != 1 {
		t.Errorf("an unchanged document must not be snapshotted again, have %d", n)
	}
}

func TestLongSessionTriggersAfterThirtyMinutesOfEdits(t *testing.T) {
	w := newWorld(t)
	page := w.page("Notes")
	for i := 0; i < 8; i++ { // an edit every 5 minutes for 35 minutes: never idle for 5 minutes
		w.edit(page, w.mila, doc(blockEntry("a", fmt.Sprintf("v%d", i))))
		w.advance(4*time.Minute + 30*time.Second)
		w.tr.Sweep()
	}
	if len(w.queued) != 1 || !strings.HasSuffix(w.queued[0], ":auto") {
		t.Fatalf("the 30 minute trigger should queue exactly one job, got %v", w.queued)
	}
}

func TestCheckpointGuardAndLeaveSnapshot(t *testing.T) {
	w := newWorld(t)
	page := w.page("Notes")
	w.edit(page, w.mila, doc(blockEntry("a", "one")))
	w.tr.Checkpoint(w.ws.Id, page.Id)
	if len(w.queued) != 1 || !strings.HasSuffix(w.queued[0], ":leave") {
		t.Fatalf("leaving a dirty page should queue a leave snapshot, got %v", w.queued)
	}
	w.snapshot(page, "leave")
	w.tr.Checkpoint(w.ws.Id, page.Id) // clean: nothing
	w.advance(10 * time.Second)
	w.edit(page, w.mila, doc(blockEntry("a", "two")))
	w.tr.Checkpoint(w.ws.Id, page.Id) // dirty but the last snapshot is 10 seconds old: guard
	if len(w.queued) != 1 {
		t.Fatalf("checkpoint within 60s of a snapshot must be ignored, got %v", w.queued)
	}
	w.advance(time.Minute)
	w.tr.Checkpoint(w.ws.Id, page.Id)
	if len(w.queued) != 2 {
		t.Fatalf("checkpoint after the guard should queue, got %v", w.queued)
	}
}

func TestBaselineSnapshotOfAPageThatHadNoHistory(t *testing.T) {
	w := newWorld(t)
	page := w.page("Old")
	w.edit(page, w.mila, doc(blockEntry("a", "original")))
	w.advance(10 * time.Minute)
	w.snapshot(page, "auto") // history starts here: the page had an empty document before
	w.advance(10 * time.Minute)
	w.edit(page, w.mila, doc(blockEntry("a", "changed")))
	w.advance(10 * time.Minute)
	w.snapshot(page, "auto")
	if n := len(w.versions(page)); n != 2 {
		t.Fatalf("want 2 snapshots, got %d", n)
	}

	// A page whose first tracked edit finds a non-empty document gets its previous state as the baseline.
	old := w.page("Older")
	if _, err := w.app.DB().NewQuery(`UPDATE items SET doc = {:d} WHERE id = {:id}`).Bind(dbx.Params{"d": doc(blockEntry("a", "before")), "id": old.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.edit(old, w.jo, doc(blockEntry("a", "after")))
	w.advance(10 * time.Minute)
	w.snapshot(old, "auto")
	rows := w.versions(old)
	if len(rows) != 2 {
		t.Fatalf("baseline plus edit expected, got %d", len(rows))
	}
	canon, ok, err := w.tr.OpenDoc(rows[0].ID, old.Id)
	if err != nil || !ok || !strings.Contains(string(canon), "before") {
		t.Errorf("first snapshot should be the baseline, got %s %v %v", canon, ok, err)
	}
}

func TestNamedSnapshotIsForcedAndSharesTheBlob(t *testing.T) {
	w := newWorld(t)
	a, b := w.page("A"), w.page("B")
	same := doc(blockEntry("a", "shared text"))
	w.edit(a, w.mila, same)
	w.edit(b, w.mila, same)
	w.advance(10 * time.Minute)
	w.snapshot(a, "auto")
	w.snapshot(b, "auto")
	va, vb := w.versions(a), w.versions(b)
	if va[0].Blob != vb[0].Blob || va[0].Hash != vb[0].Hash {
		t.Fatalf("identical documents must share one blob: %+v %+v", va[0], vb[0])
	}
	if _, err := w.tr.Named(context.Background(), a.Id, "Milestone", w.mila.Id); err != nil {
		t.Fatal(err)
	}
	rows := w.versions(a)
	if len(rows) != 2 || rows[1].Kind != "named" || rows[1].Label != "Milestone" || rows[1].Blob != rows[0].Blob {
		t.Fatalf("a named snapshot of an unchanged page adds a row on the same blob: %+v", rows)
	}
	var ref int64
	if err := w.app.DB().NewQuery(`SELECT refCount FROM blobs WHERE id = {:id}`).Bind(dbx.Params{"id": rows[0].Blob}).Row(&ref); err != nil || ref != 3 {
		t.Errorf("blob should be referenced by the three snapshots, got %d (%v)", ref, err)
	}
}

func TestAssetsSurviveGCWhileASnapshotReferencesThemUntilThinned(t *testing.T) {
	w := newWorld(t)
	page := w.page("Pics")
	sha := strings.Repeat("ab", 32)
	withImage := doc(blockEntry("a", "see asset:"+sha), fmt.Sprintf(`"img":{"id":"img","type":"Image","value":[{"props":{"src":"asset:%s"}}]}`, sha))
	w.edit(page, w.mila, withImage)
	w.advance(10 * time.Minute)
	w.snapshot(page, "auto")
	w.advance(time.Minute)
	w.edit(page, w.mila, doc(blockEntry("a", "no image any more")))
	w.advance(10 * time.Minute)
	w.snapshot(page, "auto")

	var refs int64
	row := func() {
		if err := w.app.DB().NewQuery(`SELECT refCount FROM blobs WHERE sha256 = {:s}`).Bind(dbx.Params{"s": sha}).Row(&refs); err != nil {
			t.Fatal(err)
		}
	}
	row()
	if refs != 1 {
		t.Fatalf("only the old snapshot should reference the asset now, refCount=%d", refs)
	}
	later := w.clock.Add(72 * time.Hour).UTC().Format("2006-01-02 15:04:05.000Z")
	if _, err := w.store.CollectGarbage(context.Background(), later); err != nil {
		t.Fatal(err)
	}
	row() // still there
	if refs != 1 {
		t.Fatalf("GC removed an asset an old version needs")
	}

	rows := w.versions(page)
	err := w.app.RunInTransaction(func(tx core.App) error { return doclog.Delete(tx, []string{rows[0].ID}, w.clock) })
	if err != nil {
		t.Fatal(err)
	}
	later = w.clock.Add(72 * time.Hour).UTC().Format("2006-01-02 15:04:05.000Z")
	if _, err := w.store.CollectGarbage(context.Background(), later); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := w.app.DB().NewQuery(`SELECT COUNT(*) FROM blobs WHERE sha256 = {:s}`).Bind(dbx.Params{"s": sha}).Row(&n); err != nil || n != 0 {
		t.Errorf("the asset should be collected once its last snapshot is gone, rows=%d (%v)", n, err)
	}
}

func TestAThousandPatchesWriteOneActivityRowPerUserAndSession(t *testing.T) {
	w := newWorld(t)
	page := w.page("Busy")
	before := w.tr.Writes.Load()
	for i := 0; i < 1000; i++ {
		who := w.mila
		if i%250 == 249 {
			who = w.jo
		}
		w.edit(page, who, doc(blockEntry("a", fmt.Sprintf("edit %d", i))))
		w.advance(50 * time.Millisecond)
	}
	writes := w.tr.Writes.Load() - before
	if writes > 6 { // two inserts plus a refresh per minute of editing at most
		t.Errorf("1000 patches caused %d edit-path writes", writes)
	}
	w.tr.Sweep()
	counts := map[string]int{}
	var rows []struct {
		Actor string `db:"actor"`
		Data  string `db:"data"`
	}
	if err := w.app.DB().NewQuery(`SELECT actor, data FROM activity WHERE action = 'edited' AND item = {:i}`).Bind(dbx.Params{"i": page.Id}).All(&rows); err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		counts[r.Actor]++
	}
	if counts[w.mila.Id] != 1 || counts[w.jo.Id] != 1 {
		t.Fatalf("one row per user expected, got %v", counts)
	}

	// 31 idle minutes later a new session starts a second row for the same person.
	w.advance(31 * time.Minute)
	w.edit(page, w.mila, doc(blockEntry("a", "later")))
	var n int
	if err := w.app.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE action = 'edited' AND actor = {:a}`).Bind(dbx.Params{"a": w.mila.Id}).Row(&n); err != nil || n != 2 {
		t.Errorf("a new session after the gap needs a new row, have %d (%v)", n, err)
	}
}

func TestEditingSessionContinuesAfterARestart(t *testing.T) {
	w := newWorld(t)
	page := w.page("Resumed")
	w.edit(page, w.mila, doc(blockEntry("a", "one")))
	w.advance(10 * time.Minute)
	w.tr = doclog.New(w.app, w.store) // a restart: memory is gone
	w.tr.Now = func() time.Time { return w.clock }
	w.edit(page, w.mila, doc(blockEntry("a", "two")))
	var n int
	if err := w.app.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE action = 'edited'`).Row(&n); err != nil || n != 1 {
		t.Errorf("the lookup should extend the row younger than 30 minutes, have %d rows (%v)", n, err)
	}
}

func TestRecoverMarksPagesEditedSinceTheirLastSnapshotDirty(t *testing.T) {
	w := newWorld(t)
	w.clock = time.Now() // the saved row carries the real clock's updated time
	page := w.page("Crash")
	w.edit(page, w.mila, doc(blockEntry("a", "unsaved history")))
	w.tr = doclog.New(w.app, w.store)
	w.tr.Now = func() time.Time { return w.clock }
	w.tr.Enqueue = func(_ core.App, _, item, kind string) { w.queued = append(w.queued, item+":"+kind) }
	if err := w.tr.Recover(); err != nil {
		t.Fatal(err)
	}
	w.advance(6 * time.Minute)
	w.tr.Sweep()
	if len(w.queued) != 1 {
		t.Fatalf("a recovered dirty page should be snapshotted by the sweep, got %v", w.queued)
	}
}

func TestSnapshotBlobsCountInTheQuotaAndLeaveItWhenCollected(t *testing.T) {
	w := newWorld(t)
	used := func() int64 {
		var n int64
		if err := w.app.DB().NewQuery(`SELECT storageUsed FROM workspaces WHERE id = {:id}`).Bind(dbx.Params{"id": w.ws.Id}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	page := w.page("Quota")
	start := used()
	w.edit(page, w.mila, doc(blockEntry("a", strings.Repeat("text ", 400))))
	w.advance(10 * time.Minute)
	w.snapshot(page, "auto")
	rows := w.versions(page)
	var size int64
	if err := w.app.DB().NewQuery(`SELECT size FROM blobs WHERE id = {:id}`).Bind(dbx.Params{"id": rows[0].Blob}).Row(&size); err != nil {
		t.Fatal(err)
	}
	if size == 0 || used()-start != size {
		t.Fatalf("storageUsed grew by %d, blob is %d bytes", used()-start, size)
	}
	if err := w.app.RunInTransaction(func(tx core.App) error { return doclog.Delete(tx, []string{rows[0].ID}, w.clock) }); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.CollectGarbage(context.Background(), w.clock.Add(72*time.Hour).UTC().Format("2006-01-02 15:04:05.000Z")); err != nil {
		t.Fatal(err)
	}
	if used() != start {
		t.Errorf("storageUsed should return to %d after collection, is %d", start, used())
	}
}

func TestOldVersionImagesStayReadableAndSnapshotBytesDoNot(t *testing.T) {
	w := newWorld(t)
	page := w.page("Pics")
	sha := strings.Repeat("cd", 32)
	w.edit(page, w.mila, doc(fmt.Sprintf(`"img":{"id":"img","type":"Image","value":[{"props":{"src":"asset:%s"}}]}`, sha)))
	w.advance(10 * time.Minute)
	w.snapshot(page, "auto")
	// The placeholder row has no bytes yet; fill it so CanRead has a size to report.
	if _, err := w.app.DB().NewQuery(`UPDATE blobs SET size = 5, mime = 'image/png' WHERE sha256 = {:s}`).Bind(dbx.Params{"s": sha}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.edit(page, w.mila, doc(blockEntry("a", "image removed")))
	if _, ok, err := blobs.CanRead(w.app, w.mila.Id, sha); err != nil || !ok {
		t.Fatalf("a member must read an image an old version shows: ok=%v err=%v", ok, err)
	}
	if _, ok, _ := blobs.CanRead(w.app, w.jo.Id, sha); ok {
		t.Error("a non-member must not")
	}
	rows := w.versions(page)
	var snapSHA string
	if err := w.app.DB().NewQuery(`SELECT sha256 FROM blobs WHERE id = {:id}`).Bind(dbx.Params{"id": rows[0].Blob}).Row(&snapSHA); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := blobs.CanRead(w.app, w.mila.Id, snapSHA); ok {
		t.Error("snapshot bytes are served only through the versions endpoints")
	}
}

func TestFirstEditsRightAfterTheOwnCreateOpenNoEditedRow(t *testing.T) {
	w := newWorld(t)
	page := w.page("Fresh")
	// The create row the item hooks write for a person's own new page, on the test's clock.
	created := w.clock.UTC().Format("2006-01-02 15:04:05.000Z")
	data := fmt.Sprintf(`{"name":"Fresh.dpage","type":"page","parent":"","count":1,"names":["Fresh.dpage"],"last":%q}`, created)
	if _, err := w.app.DB().NewQuery(`INSERT INTO activity (id, created, workspace, item, actor, action, data) VALUES ('c1', {:c}, {:ws}, {:item}, {:actor}, 'created', {:data})`).
		Bind(dbx.Params{"c": created, "ws": w.ws.Id, "item": page.Id, "actor": w.mila.Id, "data": data}).Execute(); err != nil {
		t.Fatal(err)
	}
	count := func(where string) int {
		var n int
		if err := w.app.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE action = 'edited' AND ` + where).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	for i := 0; i < 5; i++ {
		w.advance(20 * time.Second)
		w.edit(page, w.mila, doc(blockEntry("a", fmt.Sprintf("words %d", i))))
	}
	if n := count("1 = 1"); n != 0 {
		t.Fatalf("edits within minutes of the create are part of its row, have %d edited rows", n)
	}
	w.tr.Sweep()
	// Someone else editing is their own session, and so are Mila's edits once the create is old.
	w.edit(page, w.jo, doc(blockEntry("a", "from Jo")))
	if n := count("actor = '" + w.jo.Id + "'"); n != 1 {
		t.Errorf("another person's edit needs its row, have %d", n)
	}
	w.advance(10 * time.Minute)
	w.edit(page, w.mila, doc(blockEntry("a", "much later")))
	if n := count("actor = '" + w.mila.Id + "'"); n != 1 {
		t.Errorf("an edit after the absorb window needs its row, have %d", n)
	}
}
