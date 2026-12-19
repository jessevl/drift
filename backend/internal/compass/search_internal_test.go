// @file search_internal_test.go
// @description The search details: the query is cut on a character boundary, a picture match being read stays remembered, and a trash makes the next search read the table again and leaves the trashed item's vectors out of the next copy.
package compass

import (
	"testing"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func TestQueryIsCutOnACharacterBoundary(t *testing.T) {
	q := "aééééé" // 1 + 10 bytes
	for n := 0; n <= len(q)+1; n++ {
		got := cutBytes(q, n)
		if len(got) > n || !utf8.ValidString(got) {
			t.Fatalf("cut to %d: %q", n, got)
		}
	}
	if got := cutBytes("héllo", 2); got != "h" {
		t.Fatalf("cut through é: %q", got)
	}
}

func TestPictureMatchesStayWhileRead(t *testing.T) {
	var c matchCache
	t0 := time.Now()
	c.put("ws", "beach", []string{"a"}, t0)
	if got := c.get("ws", "beach", t0.Add(matchesTTL-time.Minute)); len(got) != 1 {
		t.Fatal("lost before its time")
	}
	if got := c.get("ws", "Beach", t0.Add(2*matchesTTL-2*time.Minute)); len(got) != 1 {
		t.Fatal("a match being read was dropped")
	}
	if got := c.get("ws", "beach", t0.Add(4*matchesTTL)); got != nil {
		t.Fatal("an unread match was kept")
	}
}

func TestTrashedItemsLeaveTheCopy(t *testing.T) {
	app := testutil.NewApp(t)
	u := testutil.CreateUser(t, app, "o@example.com")
	ws := testutil.CreateWorkspace(t, app, u, "Home")
	s := &Service{App: app, Now: time.Now, index: newVectorIndex()}
	var ids []string
	for _, name := range []string{"a.jpg", "b.jpg"} {
		it := testutil.CreateItem(t, app, ws, "", name, "file")
		ids = append(ids, it.Id)
		if err := s.storeVectors(ws.Id, it.Id, SpaceImage, "m", "v1", []Chunk{{Vec: []float32{1, 0}}}); err != nil {
			t.Fatal(err)
		}
	}
	b, err := s.index.load(app, ws.Id, SpaceImage, "m")
	if err != nil || len(b.items) != 2 {
		t.Fatalf("copy: %v %v", b, err)
	}
	if _, err := app.DB().NewQuery(`UPDATE items SET deleted = '2026-12-01' WHERE id = {:id}`).Bind(dbx.Params{"id": ids[0]}).Execute(); err != nil {
		t.Fatal(err)
	}
	s.StaleWorkspace(ws.Id)
	// Unlike new vectors, which a copy loaded just now may miss for a minute, a trash is seen by the next search.
	b, err = s.index.load(app, ws.Id, SpaceImage, "m")
	if err != nil || len(b.items) != 1 || b.items[0] != ids[1] {
		t.Fatalf("after the trash: %v %v", b.items, err)
	}
}
