// @file unassigned_test.go
// @description Tests the "Not yet named" list (`GET /api/faces?unassigned=1`: order, keyset pages, total, membership, People off, trashed photos) and the learning loop (naming a face queues one `faces-learn` job per burst; the job assigns close faces, queues "Is this Ana?" for near ones and leaves a rejected face alone).
// Used by: go test.
package faces_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/faces"
	"drift/internal/testutil"
)

// unassignedWorld has n photos with one face each; photo i has quality i/10 (so the order is known) and its own direction.
func unassignedWorld(t *testing.T, n int) (*world, []string) {
	w := newWorld(t)
	w.enable()
	var ids []string
	for i := 0; i < n; i++ {
		f := face(direction(i, i+1, 0), 0.3)
		f.Quality = float32(i+1) / 10
		level := uint8(20 + 10*i)
		w.stub[level] = []faces.Found{f}
		ids = append(ids, w.photo(level))
	}
	w.scanAll()
	return w, ids
}

func faceIDs(out map[string]any) []string {
	var ids []string
	for _, f := range out["faces"].([]any) {
		ids = append(ids, f.(map[string]any)["id"].(string))
	}
	return ids
}

func TestUnassignedFacesPageBestFirstWithATotal(t *testing.T) {
	w, photos := unassignedWorld(t, 5)
	first := w.ok("GET", "/api/faces?unassigned=1&limit=2", w.member, "")
	if first["total"].(float64) != 5 || first["next"] == "" || len(first["faces"].([]any)) != 2 {
		t.Fatalf("first page: %v", first)
	}
	top := first["faces"].([]any)[0].(map[string]any)
	if top["item"] != photos[4] || top["thumb"] == "" || top["person"] != "" {
		t.Fatalf("best face first: %v", top)
	}
	second := w.ok("GET", "/api/faces?unassigned=1&limit=2&after="+first["next"].(string), w.member, "")
	if _, ok := second["total"]; ok || len(second["faces"].([]any)) != 2 || second["next"] == "" {
		t.Fatalf("second page: %v", second)
	}
	last := w.ok("GET", "/api/faces?unassigned=1&limit=2&after="+second["next"].(string), w.member, "")
	if len(last["faces"].([]any)) != 1 || last["next"] != "" {
		t.Fatalf("last page: %v", last)
	}
	seen := map[string]bool{}
	for _, page := range []map[string]any{first, second, last} {
		for _, id := range faceIDs(page) {
			if seen[id] {
				t.Fatalf("face %s on two pages", id)
			}
			seen[id] = true
		}
	}
	if len(seen) != 5 {
		t.Fatalf("%d faces over the pages, want 5", len(seen))
	}
	// Naming one takes it off the list; a face in the trash is not offered.
	w.ok("PATCH", "/api/faces/"+faceIDs(first)[0], w.member, `{"name":"Ana"}`)
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET deleted = '2026-01-01 00:00:00.000Z' WHERE id = {:id}`).Bind(map[string]any{"id": photos[0]}).Execute(); err != nil {
		t.Fatal(err)
	}
	if got := w.ok("GET", "/api/faces?unassigned=1", w.member, ""); got["total"].(float64) != 3 || len(got["faces"].([]any)) != 3 {
		t.Fatalf("after naming one and trashing one: %v", got)
	}
}

func TestUnassignedFacesAreGuarded(t *testing.T) {
	w, _ := unassignedWorld(t, 1)
	for _, q := range []string{"limit=0", "limit=x", "after=%25%25"} {
		if code, _ := w.call("GET", "/api/faces?unassigned=1&"+q, w.member, ""); code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", q, code)
		}
	}
	if code, _ := w.call("GET", "/api/faces?unassigned=1", "", ""); code != http.StatusUnauthorized {
		t.Errorf("signed out: %d", code)
	}
	w.ok("PATCH", "/api/people/settings", w.owner, `{"enabled":false}`)
	if code, _ := w.call("GET", "/api/faces?unassigned=1", w.member, ""); code != http.StatusConflict {
		t.Errorf("People off: %d", code)
	}
}

func TestNamingAFaceQueuesLearningAndTheJobFindsTheirOtherFaces(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.now = time.Now().Add(-time.Minute) // the queue runs on the real clock
	ana := func(tilt float64) faces.Found { return face(direction(0, 1, tilt), 0.3) }
	w.stub[20], w.stub[30], w.stub[40], w.stub[50], w.stub[60] =
		[]faces.Found{ana(0)}, []faces.Found{ana(0.1)}, []faces.Found{ana(1.1)}, []faces.Found{ana(0.1)}, []faces.Found{face(direction(5, 6, 0), 0.3)}
	var ids []string
	for _, r := range []uint8{20, 30, 40, 50, 60} {
		ids = append(ids, w.photo(r))
	}
	w.scanAll()
	faceOf := func(item string) string {
		return w.ok("GET", "/api/faces?item="+item, w.member, "")["faces"].([]any)[0].(map[string]any)["id"].(string)
	}
	state := func(item string) map[string]any {
		return w.ok("GET", "/api/faces?item="+item, w.member, "")["faces"].([]any)[0].(map[string]any)
	}
	if _, err := w.s.App.DB().NewQuery(`DELETE FROM jobs WHERE type = 'faces-cluster'`).Execute(); err != nil {
		t.Fatal(err)
	}
	named := w.ok("PATCH", "/api/faces/"+faceOf(ids[0]), w.member, `{"name":"Ana"}`)
	aid := named["person"].(string)
	w.ok("PATCH", "/api/faces/"+faceOf(ids[3]), w.member, `{"reject":"`+aid+`"}`) // "not Ana"
	w.ok("PATCH", "/api/faces/"+faceOf(ids[0]), w.member, `{"name":"Ana"}`)       // a second answer joins the same job
	pending := `SELECT COUNT(*) FROM jobs WHERE type = 'faces-learn' AND state = 'pending'`
	if n := w.count(pending); n != 1 {
		t.Fatalf("%d learning jobs after a burst of answers", n)
	}
	var runAfter string
	if err := w.s.App.DB().NewQuery(`SELECT runAfter FROM jobs WHERE type = 'faces-learn'`).Row(&runAfter); err != nil {
		t.Fatal(err)
	}
	if want := w.now.Add(faces.LearnSettle).UTC().Format("2006-01-02 15:04:05"); runAfter[:19] != want {
		t.Fatalf("learning runs at %s, want %s", runAfter, want)
	}
	m := w.svc.Jobs
	m.PollInterval = 20 * time.Millisecond
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Stop)
	for deadline := time.Now().Add(10 * time.Second); w.count(pending) > 0 && time.Now().Before(deadline); {
		time.Sleep(30 * time.Millisecond)
	}
	m.Stop()
	if n := w.count(`SELECT COUNT(*) FROM jobs WHERE type = 'faces-learn' AND state = 'done'`); n != 1 {
		t.Fatalf("learning job did not finish (%d done)", n)
	}
	if f := state(ids[1]); f["person"] != aid || f["assignedBy"] != "auto" {
		t.Fatalf("a close face was not assigned: %v", f)
	}
	if f := state(ids[2]); f["person"] != "" || f["suggested"] == nil {
		t.Fatalf("a near face is not a question: %v", f)
	}
	if f := state(ids[3]); f["person"] != "" || f["suggested"] != nil {
		t.Fatalf("a rejected face was offered again: %v", f)
	}
	if f := state(ids[4]); f["person"] != "" || f["suggested"] != nil {
		t.Fatalf("a stranger was matched: %v", f)
	}
}

func TestNotAFaceFilesTheFaceUnderHiddenPeople(t *testing.T) {
	w, _ := unassignedWorld(t, 3)
	list := w.ok("GET", "/api/faces?unassigned=1", w.member, "")
	ids := faceIDs(list)
	for _, id := range ids[:2] {
		if got := w.ok("PATCH", "/api/faces/"+id, w.member, `{"hide":true}`); got["person"] == "" || got["assignedBy"] != "user" {
			t.Fatalf("hidden face: %v", got)
		}
	}
	if got := w.ok("GET", "/api/faces?unassigned=1", w.member, ""); got["total"].(float64) != 1 {
		t.Fatalf("after hiding two: %v", got)
	}
	// Both sit with one hidden person, who is not listed unless asked for and can be shown again.
	if got := w.ok("GET", "/api/people", w.member, ""); len(got["people"].([]any))+len(got["suggested"].([]any)) != 0 || got["hiddenCount"].(float64) != 1 {
		t.Fatalf("people after hiding: %v", got)
	}
	hidden := w.ok("GET", "/api/people?hidden=1", w.member, "")["hidden"].([]any)
	if len(hidden) != 1 || hidden[0].(map[string]any)["faceCount"].(float64) != 2 {
		t.Fatalf("hidden people: %v", hidden)
	}
}

// Photos shows only its folders: faces on photos outside them are not offered, and a person's count is the
// number of photos that Photos shows. The scan itself is not scoped, so a folder chosen later finds its faces ready.
func TestFacesFollowThePhotosFolders(t *testing.T) {
	testutil.UseRealPhotoScope(t)
	w, _ := unassignedWorld(t, 3)
	if _, err := w.s.App.DB().NewQuery("DELETE FROM photo_scopes").Execute(); err != nil {
		t.Fatal(err)
	}
	if out := w.ok("GET", "/api/faces?unassigned=1", w.member, ""); out["total"].(float64) != 0 || len(out["faces"].([]any)) != 0 {
		t.Fatalf("photos outside the Photos folders: %v", out)
	}
	if _, err := w.s.App.DB().NewQuery("INSERT INTO photo_scopes (workspace, prefix) VALUES ({:ws}, '')").Bind(dbx.Params{"ws": w.ws.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	out := w.ok("GET", "/api/faces?unassigned=1", w.member, "")
	if out["total"].(float64) != 3 {
		t.Fatalf("photos inside: %v", out)
	}
	w.ok("PATCH", "/api/faces/"+faceIDs(out)[0], w.member, `{"name":"Ana"}`)
	people := w.ok("GET", "/api/people", w.member, "")["people"].([]any)
	if len(people) != 1 || people[0].(map[string]any)["faceCount"].(float64) != 1 {
		t.Fatalf("people inside: %v", people)
	}
	if _, err := w.s.App.DB().NewQuery("DELETE FROM photo_scopes").Execute(); err != nil {
		t.Fatal(err)
	}
	if people := w.ok("GET", "/api/people", w.member, "")["people"].([]any); len(people) != 0 {
		t.Fatalf("a person with no photo in the folders is not listed: %v", people)
	}
}
