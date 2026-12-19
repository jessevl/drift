// @file person_test.go
// @description `person:Ana` in a search: the term leaves the words, alone it lists the person's photos, with words it narrows a name search, and an unknown name finds nothing.
package search_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

func TestPersonTerm(t *testing.T) {
	w := newWorld(t)
	beach := w.item("", "Beach.jpg", types.TypeFile)
	w.item("", "Beach notes.txt", types.TypeFile)
	dinner := w.item("", "Dinner.jpg", types.TypeFile)
	ws := beach.GetString("workspace")
	db := w.s.App.DB()
	if _, err := db.NewQuery(`INSERT INTO people (id, workspace, name, nameKey) VALUES ('pana', {:ws}, 'Ana Maria', 'ana maria')`).Bind(dbx.Params{"ws": ws}).Execute(); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{beach.Id, dinner.Id} {
		if _, err := db.NewQuery(`INSERT INTO faces (id, workspace, item, person) VALUES ({:id}, {:ws}, {:item}, 'pana')`).Bind(dbx.Params{"id": "f" + id, "ws": ws, "item": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	if got := w.names(`person:"ana maria"`); len(got) != 2 {
		t.Fatalf("person alone: %v", got)
	}
	if got := w.names(`beach person:"Ana Maria"`); !eq(got, []string{"Beach.jpg"}) {
		t.Fatalf("words and person: %v", got)
	}
	if got := w.names(`person:Nobody`); len(got) != 0 {
		t.Fatalf("unknown person: %v", got)
	}
}
