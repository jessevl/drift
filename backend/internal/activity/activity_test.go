// @file activity_test.go
// @description Tests burst combining (12 creates in 10 s give one row with count 12), the 60 s window, separate keys, pruning, and restores of one page to earlier versions staying one row.
package activity

import (
	"encoding/json"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/testutil"
)

type fixture struct {
	t     *testing.T
	clock time.Time
	ws    string
	user  string
	app   *tests.TestApp
}

func setup(t *testing.T) (*fixture, func(time.Duration)) {
	t.Helper()
	app := testutil.NewApp(t)
	owner := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, owner, "Team")
	f := &fixture{t: t, clock: time.Date(2026, 10, 11, 12, 0, 0, 0, time.UTC), ws: ws.Id, user: owner.Id, app: app}
	prev := now
	now = func() time.Time { return f.clock }
	t.Cleanup(func() { now = prev })
	return f, func(d time.Duration) { f.clock = f.clock.Add(d) }
}

func (f *fixture) record(action, item, name, parent string) {
	f.t.Helper()
	err := Record(f.app.DB(), Event{Workspace: f.ws, Item: item, Actor: f.user, Action: action, Name: name, Type: "file", Parent: parent})
	if err != nil {
		f.t.Fatal(err)
	}
}

type row struct {
	ID     string `db:"id"`
	Item   string `db:"item"`
	Action string `db:"action"`
	Data   string `db:"data"`
}

func (f *fixture) rows() []row {
	f.t.Helper()
	var rows []row
	if err := f.app.DB().NewQuery("SELECT id, item, action, data FROM activity ORDER BY created, id").All(&rows); err != nil {
		f.t.Fatal(err)
	}
	return rows
}

func dataOf(t *testing.T, r row) Data {
	t.Helper()
	var d Data
	if err := json.Unmarshal([]byte(r.Data), &d); err != nil {
		t.Fatal(err)
	}
	return d
}

func TestTwelveCreatesInTenSecondsMakeOneRow(t *testing.T) {
	f, advance := setup(t)
	for i := 0; i < 12; i++ {
		f.record(Created, "item"+string(rune('a'+i)), "photo"+string(rune('a'+i))+".jpg", "folder1")
		advance(800 * time.Millisecond)
	}
	rows := f.rows()
	if len(rows) != 1 {
		t.Fatalf("rows = %d, want 1", len(rows))
	}
	d := dataOf(t, rows[0])
	if d.Count != 12 {
		t.Errorf("count = %d, want 12", d.Count)
	}
	if rows[0].Item != "folder1" {
		t.Errorf("a burst belongs to its folder; item = %q", rows[0].Item)
	}
	if len(d.Names) != maxNames || d.Names[0] != "photoa.jpg" {
		t.Errorf("names = %v", d.Names)
	}
}

func TestASingleEventBelongsToItsItem(t *testing.T) {
	f, _ := setup(t)
	f.record(Created, "item1", "a.txt", "folder1")
	rows := f.rows()
	if len(rows) != 1 || rows[0].Item != "item1" || dataOf(t, rows[0]).Count != 1 {
		t.Errorf("rows = %+v", rows)
	}
}

func TestTheWindowSlidesAndThenCloses(t *testing.T) {
	f, advance := setup(t)
	for i := 0; i < 5; i++ { // 50 s apart: each is within 60 s of the previous one, so the burst keeps going
		f.record(Created, "i", "n", "p")
		advance(50 * time.Second)
	}
	if rows := f.rows(); len(rows) != 1 || dataOf(t, rows[0]).Count != 5 {
		t.Fatalf("rows = %+v, want one row with count 5", rows)
	}
	advance(61 * time.Second)
	f.record(Created, "i", "n", "p")
	if rows := f.rows(); len(rows) != 2 {
		t.Errorf("after the window closed rows = %d, want 2", len(rows))
	}
}

func TestDifferentActionsParentsAndActorsStaySeparate(t *testing.T) {
	f, _ := setup(t)
	f.record(Created, "1", "a", "p1")
	f.record(Created, "2", "b", "p2")
	f.record(Renamed, "3", "c", "p1")
	other := testutil.CreateUser(t, f.app, "b@example.com")
	err := Record(f.app.DB(), Event{Workspace: f.ws, Item: "4", Actor: other.Id, Action: Created, Name: "d", Type: "file", Parent: "p1"})
	if err != nil {
		t.Fatal(err)
	}
	if rows := f.rows(); len(rows) != 4 {
		t.Errorf("rows = %d, want 4", len(rows))
	}
}

func TestPruneRemovesOldEntries(t *testing.T) {
	f, advance := setup(t)
	f.record(Created, "old", "a", "p")
	advance(Retention + time.Hour)
	f.record(Created, "new", "b", "p2")
	n, err := Prune(f.app, f.clock)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Errorf("pruned %d, want 1", n)
	}
	if rows := f.rows(); len(rows) != 1 || rows[0].Item != "new" {
		t.Errorf("rows = %+v", rows)
	}
}

func TestARenameRightAfterTheOwnCreateRenamesTheCreateRow(t *testing.T) {
	f, advance := setup(t)
	f.record(Created, "page1", "Untitled.dpage", "p")
	advance(40 * time.Second)
	f.record(Renamed, "page1", "Quiet tools.dpage", "p")
	advance(20 * time.Second)
	f.record(Renamed, "page1", "Quiet tools, a draft.dpage", "p")
	rows := f.rows()
	if len(rows) != 1 || rows[0].Action != Created || rows[0].Item != "page1" {
		t.Fatalf("rows = %+v, want one created row", rows)
	}
	d := dataOf(t, rows[0])
	if d.Name != "Quiet tools, a draft.dpage" || len(d.Names) != 1 || d.Names[0] != d.Name || d.Count != 1 {
		t.Errorf("data = %+v, want the latest name and a count of 1", d)
	}
}

func TestARenameLaterOrByAnotherPersonOrOfABurstStaysARow(t *testing.T) {
	f, advance := setup(t)
	f.record(Created, "late", "Untitled.dpage", "p")
	advance(CreateAbsorb + time.Minute)
	f.record(Renamed, "late", "Late.dpage", "p")

	other := testutil.CreateUser(t, f.app, "b@example.com")
	f.record(Created, "theirs", "Untitled.dpage", "q")
	if err := Record(f.app.DB(), Event{Workspace: f.ws, Item: "theirs", Actor: other.Id, Action: Renamed, Name: "Theirs.dpage", Type: "file", Parent: "q"}); err != nil {
		t.Fatal(err)
	}

	// A rename of an item that is not in the burst's names (an older item of the same folder) is its own row.
	f.record(Created, "x1", "a", "r")
	f.record(Created, "x2", "b", "r")
	f.rename("old", "c", "c2", "r")

	var renamed int
	for _, r := range f.rows() {
		if r.Action == Renamed {
			renamed++
		}
	}
	if renamed != 3 {
		t.Errorf("renamed rows = %d, want 3 (late, other person, not in the burst)", renamed)
	}
}

func (f *fixture) rename(item, from, to, parent string) {
	f.t.Helper()
	if err := Record(f.app.DB(), Event{Workspace: f.ws, Item: item, Actor: f.user, Action: Renamed, Name: to, From: from, Type: "file", Parent: parent}); err != nil {
		f.t.Fatal(err)
	}
}

// Two subpages added to a page within a minute ("You added 2 pages to Ideas"), the second then named in its title.
func TestNamingAPageOfAFreshBurstRenamesItInTheBurst(t *testing.T) {
	f, advance := setup(t)
	f.record(Created, "childA", "R6 child A.dpage", "ideas")
	advance(20 * time.Second)
	f.record(Created, "childB", "Untitled.dpage", "ideas")
	advance(15 * time.Second)
	f.rename("childB", "Untitled.dpage", "R6 child B.dpage", "ideas")
	rows := f.rows()
	if len(rows) != 1 || rows[0].Action != Created || rows[0].Item != "ideas" {
		t.Fatalf("rows = %+v, want the one burst row of the folder", rows)
	}
	d := dataOf(t, rows[0])
	if d.Count != 2 || len(d.Names) != 2 || d.Names[0] != "R6 child A.dpage" || d.Names[1] != "R6 child B.dpage" {
		t.Errorf("data = %+v, want 2 pages named R6 child A and R6 child B", d)
	}
	// Past the absorb window a rename is its own row again.
	advance(CreateAbsorb + time.Minute)
	f.rename("childB", "R6 child B.dpage", "Later.dpage", "ideas")
	if rows := f.rows(); len(rows) != 2 || rows[1].Action != Renamed {
		t.Errorf("rows = %+v, want a renamed row after the window", rows)
	}
}

func TestCreatedRecentlyAnswersOnlyForASingleFreshCreate(t *testing.T) {
	f, advance := setup(t)
	f.record(Created, "page1", "Untitled.dpage", "p")
	until, ok, err := CreatedRecently(f.app.DB(), f.ws, f.user, "page1", f.clock)
	if err != nil || !ok || !until.Equal(f.clock.Add(CreateAbsorb)) {
		t.Fatalf("fresh create: until=%v ok=%v err=%v", until, ok, err)
	}
	if _, ok, _ := CreatedRecently(f.app.DB(), f.ws, f.user, "other", f.clock); ok {
		t.Error("an item with no create row must not absorb edits")
	}
	advance(CreateAbsorb + time.Second)
	if _, ok, _ := CreatedRecently(f.app.DB(), f.ws, f.user, "page1", f.clock); ok {
		t.Error("an old create must not absorb edits")
	}
}

func TestRestoringVersionsOfOnePageIsOneRow(t *testing.T) {
	f, advance := setup(t)
	restore := func(item, name, version string) {
		t.Helper()
		if err := Record(f.app.DB(), Event{Workspace: f.ws, Item: item, Actor: f.user, Action: Restored, Name: name, Type: "page", Parent: "folder1", Version: version}); err != nil {
			t.Fatal(err)
		}
	}
	restore("essay", "The slow web.dpage", "2026-10-11 10:00:00.000Z")
	advance(10 * time.Second)
	restore("essay", "The slow web.dpage", "Before review")
	advance(10 * time.Second)
	restore("essay", "The slow web.dpage", "2026-10-11 11:00:00.000Z")
	rows := f.rows()
	if len(rows) != 1 {
		t.Fatalf("rows = %d, want 1 (three restores of one page are one row)", len(rows))
	}
	d := dataOf(t, rows[0])
	if rows[0].Item != "essay" || d.Count != 1 || d.Version != "2026-10-11 11:00:00.000Z" {
		t.Fatalf("row = item %q count %d version %q, want the page's own row, count 1, the last version", rows[0].Item, d.Count, d.Version)
	}

	// Another page's version restore, and an item restored from the trash, stay rows of their own.
	advance(5 * time.Second)
	restore("other", "Notes.dpage", "Draft")
	f.record(Restored, "trashed", "Old.dpage", "folder1")
	if got := len(f.rows()); got != 3 {
		t.Fatalf("rows = %d, want 3", got)
	}
}
