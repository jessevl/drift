// @file regroup_test.go
// @description Tests what the grouping run does to people that exist: a mother who was given her daughters' faces loses them again and keeps her own, a suggested person who was several people is split, a named person keeps faces that merely look different, an answer given while the run works is kept, faces the machine added do not move a person's centre, and the jobs that start a run.
// Used by: go test.
package faces_test

import (
	"context"
	"fmt"
	"math/rand"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/faces"
)

// kin is a face of one of three relatives (see madeUp in grouping_test.go for the numbers).
func kin(r *rand.Rand, person int) faces.Embedding {
	var c faces.Centre
	for i := range c {
		c[i] = float32(r.NormFloat64() * 0.057)
	}
	c[0] += 0.68
	c[20+person] += 0.4
	e, _ := c.Unit()
	return e
}

func (w *world) person(id, name string) {
	w.t.Helper()
	w.exec(`INSERT INTO people (id, workspace, name, nameKey, created, updated) VALUES ({:id}, {:ws}, {:n}, LOWER({:n}), '', '')`, dbx.Params{"id": id, "n": name})
}

func (w *world) exec(q string, p dbx.Params) {
	w.t.Helper()
	p["ws"] = w.ws.Id
	if _, err := w.s.App.DB().NewQuery(q).Bind(p).Execute(); err != nil {
		w.t.Fatal(err)
	}
}

// stored writes a face that an earlier run gave to somebody.
func (w *world) stored(id, photo string, e faces.Embedding, person, by string) {
	w.t.Helper()
	w.exec(`INSERT INTO faces (id, workspace, item, w, h, score, quality, embedding, person, assignedBy) VALUES ({:id}, {:ws}, {:item}, 0.2, 0.2, 0.9, 0.9, {:e}, {:p}, {:by})`,
		dbx.Params{"id": id, "item": photo, "e": e.Encode(), "p": person, "by": by})
	w.exec(`UPDATE people SET faceCount = faceCount + 1 WHERE id = {:p}`, dbx.Params{"p": person})
}

// family stores 40 photos of each relative, every other one of all three together, the way `who` says an earlier
// version filed them; the ids are face-<relative>-<n>.
func (w *world) family(who func(person, n int) (id, by string)) {
	r := rand.New(rand.NewSource(7))
	for n := 0; n < 40; n++ {
		for person := 0; person < 3; person++ {
			photo := fmt.Sprintf("photo-%d", n)
			if n%2 == 1 {
				photo = fmt.Sprintf("photo-%d-%d", n, person)
			}
			id, by := who(person, n)
			w.stored(fmt.Sprintf("face-%d-%d", person, n), photo, kin(r, person), id, by)
		}
	}
}

func (w *world) cluster() {
	w.t.Helper()
	if err := w.svc.Cluster(context.Background(), w.ws.Id); err != nil {
		w.t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM people p WHERE workspace = {:ws} AND faceCount != (SELECT COUNT(*) FROM faces WHERE person = p.id)`); n != 0 {
		w.t.Fatalf("%d people have a wrong face count", n)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws} AND person != '' AND person NOT IN (SELECT id FROM people)`); n != 0 {
		w.t.Fatalf("%d faces are of a person who does not exist", n)
	}
}

// facesOf counts the faces of a relative that are filed under a person.
func (w *world) facesOf(person int, id string) int {
	return w.count(fmt.Sprintf(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws} AND id LIKE 'face-%d-%%' AND person = '%s'`, person, id))
}

// largestGroup is the person who has most faces of a relative.
func (w *world) largestGroup(person int) (id string, n int) {
	w.t.Helper()
	if err := w.s.App.DB().NewQuery(fmt.Sprintf(`SELECT person, COUNT(*) FROM faces WHERE id LIKE 'face-%d-%%' AND person != '' GROUP BY person ORDER BY 2 DESC LIMIT 1`, person)).Row(&id, &n); err != nil {
		w.t.Fatal(err)
	}
	return id, n
}

func TestDaughtersFiledUnderTheirMotherLeaveHerAgain(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.person("mother", "Ana")
	w.family(func(person, n int) (string, string) {
		if person == 0 && n < 5 {
			return "mother", faces.ByUser
		}
		return "mother", faces.ByAuto // what a centre that drifts did
	})
	w.cluster()
	if n := w.facesOf(0, "mother"); n < 35 {
		t.Fatalf("the mother kept %d of her 40 faces", n)
	}
	for person := 1; person < 3; person++ {
		if n := w.facesOf(person, "mother"); n > 0 {
			t.Fatalf("%d faces of daughter %d are still the mother's", n, person)
		}
		if id, n := w.largestGroup(person); n < 35 || w.facesOf(3-person, id) > 0 {
			t.Fatalf("daughter %d: a group of %d, %d of her sister in it", person, n, w.facesOf(3-person, id))
		}
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws} AND person = 'mother' AND assignedBy = 'user'`); n != 5 {
		t.Fatalf("%d of the 5 confirmed faces are left", n)
	}
	before := w.count(`SELECT COUNT(*) FROM people WHERE workspace = {:ws}`)
	w.cluster() // settled: the same people again
	if n := w.count(`SELECT COUNT(*) FROM people WHERE workspace = {:ws}`); n != before || w.facesOf(0, "mother") < 35 {
		t.Fatalf("a second run made %d people of %d", n, before)
	}
}

func TestAGroupOfSeveralPeopleIsSplit(t *testing.T) {
	for _, name := range []string{"", "Ana"} {
		t.Run("named "+name, func(t *testing.T) {
			w := newWorld(t)
			w.enable()
			w.person("all", name)
			w.family(func(int, int) (string, string) { return "all", faces.ByCluster })
			w.cluster()
			kept := 0
			ids := map[string]bool{}
			for person := 0; person < 3; person++ {
				id, n := w.largestGroup(person)
				if n < 35 {
					t.Fatalf("the largest group of relative %d has %d of 40 faces", person, n)
				}
				ids[id] = true
				if id == "all" {
					kept++
				}
			}
			if len(ids) != 3 || kept != 1 {
				t.Fatalf("the three are %d people, %d of them the group that was there", len(ids), kept)
			}
		})
	}
}

func TestANamedPersonKeepsFacesThatOnlyLookDifferent(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.person("ana", "Ana")
	// As a child and grown up: two tight groups that are not alike enough to join, never in one photo.
	for n := 0; n < 10; n++ {
		w.stored(fmt.Sprintf("face-0-%d", n), fmt.Sprintf("old-%d", n), direction(0, 1, 0.02*float64(n)), "ana", faces.ByCluster)
		w.stored(fmt.Sprintf("face-1-%d", n), fmt.Sprintf("new-%d", n), direction(0, 1, 1.15+0.02*float64(n)), "ana", faces.ByCluster)
	}
	w.cluster()
	if a, b := w.facesOf(0, "ana"), w.facesOf(1, "ana"); a != 10 || b != 10 {
		t.Fatalf("Ana kept %d and %d of 10 and 10 faces", a, b)
	}
}

func TestAnAnswerGivenDuringTheRunIsKept(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.person("mother", "Ana")
	w.person("other", "Eva")
	w.family(func(person, n int) (string, string) {
		if person == 0 {
			return "mother", faces.ByUser
		}
		return "mother", faces.ByAuto
	})
	// The run has read the faces when it makes its first new person; the answer comes right then.
	w.exec(`CREATE TRIGGER answered AFTER INSERT ON people BEGIN
		UPDATE faces SET person = 'other', assignedBy = 'user' WHERE id = 'face-2-39'; END`, dbx.Params{})
	if err := w.svc.Cluster(context.Background(), w.ws.Id); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws} AND id = 'face-2-39' AND person = 'other' AND assignedBy = 'user'`); n != 1 {
		t.Fatal("the run wrote over an answer given while it worked")
	}
}

func TestFacesTheMachineAddsDoNotMoveTheCentre(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.stub[20] = []faces.Found{face(direction(0, 1, 0), 0.3)}
	w.stub[30] = []faces.Found{face(direction(0, 1, 0.9), 0.3)}
	first, second := w.photo(20), w.photo(30)
	centre := func() string {
		var hex string
		if err := w.s.App.DB().NewQuery(`SELECT hex(centre) FROM people WHERE nameKey = 'ana'`).Row(&hex); err != nil {
			t.Fatal(err)
		}
		return hex
	}
	idOf := func(item string) map[string]any {
		return w.ok("GET", "/api/faces?item="+item, w.member, "")["faces"].([]any)[0].(map[string]any)
	}
	if err := w.svc.Step(context.Background(), w.ws.Id, first); err != nil {
		t.Fatal(err)
	}
	w.ok("PATCH", "/api/faces/"+idOf(first)["id"].(string), w.member, `{"name":"Ana"}`)
	before := centre()
	if err := w.svc.Step(context.Background(), w.ws.Id, second); err != nil {
		t.Fatal(err)
	}
	f := idOf(second)
	if f["assignedBy"] != faces.ByAuto || centre() != before {
		t.Fatalf("added by %v; the centre moved: %v", f["assignedBy"], centre() != before)
	}
	// Confirming it does move the centre, and taking the answer back undoes that.
	w.ok("PATCH", "/api/faces/"+f["id"].(string), w.member, `{"name":"Ana"}`)
	if centre() == before {
		t.Fatal("a confirmed face does not count")
	}
	w.ok("PATCH", "/api/faces/"+f["id"].(string), w.member, `{"person":""}`)
	if w.count(`SELECT faceCount FROM people WHERE nameKey = 'ana' AND workspace = {:ws}`) != 1 {
		t.Fatal("the face is still counted")
	}
}

func TestWhatStartsAGrouping(t *testing.T) {
	w := newWorld(t)
	w.enable()
	queued := func() (n int, at string) {
		n = w.count(`SELECT COUNT(*) FROM jobs WHERE type = 'faces-cluster' AND state = 'pending' AND target = {:ws}`)
		_ = w.s.App.DB().NewQuery(`SELECT runAfter FROM jobs WHERE type = 'faces-cluster' AND state = 'pending'`).Row(&at)
		return n, at
	}
	w.svc.CompassChanged()
	if n, _ := queued(); n != 0 {
		t.Fatal("Compass coming back queued a grouping")
	}
	w.svc.Start()
	if n, _ := queued(); n != 1 {
		t.Fatalf("%d groupings queued at start", n)
	}
	w.exec(`DELETE FROM jobs`, dbx.Params{})
	w.person("ana", "Ana")
	w.stored("face-0-0", "photo", direction(0, 1, 0), "ana", faces.ByAuto)
	w.ok("DELETE", "/api/people/ana", w.member, "")
	n, at := queued()
	if want := w.now.Add(faces.LearnSettle).UTC().Format("2006-01-02 15:04:05"); n != 1 || at[:19] != want {
		t.Fatalf("after removing a person: %d groupings, the first at %s, want %s", n, at, want)
	}
}
