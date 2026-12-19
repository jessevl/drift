// @file person_photo_test.go
// @description The `person` field's photo operators (People): photos with or without a face of the named person, matched by name ignoring case, two rules for "Ana and Ben", nothing for an unknown name, and the sentence.
package engine_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/smart"
)

func (f *fixture) faceOf(item, person, name string) {
	f.t.Helper()
	db := f.app.DB()
	if _, err := db.NewQuery(`INSERT INTO people (id, workspace, name, nameKey, faceCount) VALUES ({:p}, {:ws}, {:n}, lower({:n}), 1) ON CONFLICT DO NOTHING`).
		Bind(dbx.Params{"p": person, "ws": f.ws.Id, "n": name}).Execute(); err != nil {
		f.t.Fatal(err)
	}
	if _, err := db.NewQuery(`INSERT INTO faces (id, workspace, item, person) VALUES ({:id}, {:ws}, {:item}, {:p})`).
		Bind(dbx.Params{"id": item + person, "ws": f.ws.Id, "item": f.ids[item], "p": person}).Execute(); err != nil {
		f.t.Fatal(err)
	}
}

func TestPersonInPhoto(t *testing.T) {
	f := newFixture(t)
	f.add(spec{name: "beach.jpg", typ: "file", mime: "image/jpeg", taken: "2025-07-01 10:00:00.000Z"})
	f.add(spec{name: "dinner.jpg", typ: "file", mime: "image/jpeg", taken: "2025-08-01 10:00:00.000Z"})
	f.add(spec{name: "alone.jpg", typ: "file", mime: "image/jpeg", taken: "2025-09-01 10:00:00.000Z"})
	f.faceOf("beach.jpg", "pana", "Ana")
	f.faceOf("beach.jpg", "pben", "Ben")
	f.faceOf("dinner.jpg", "pana", "Ana")
	in := func(name string) string { return rule("person", "in_photo", `"`+name+`"`) }
	if got := f.run(mk(`"photo"`, all(in("ana")))); strings.Join(got, ",") != "beach.jpg,dinner.jpg" {
		t.Errorf("with Ana: %v", got)
	}
	if got := f.run(mk(`"photo"`, all(in("Ana"), in("Ben")))); strings.Join(got, ",") != "beach.jpg" {
		t.Errorf("with Ana and Ben: %v", got)
	}
	if got := f.run(mk(`"photo"`, all(rule("person", "not_in_photo", `"Ana"`)))); !contains(got, "alone.jpg") || contains(got, "beach.jpg") {
		t.Errorf("without Ana: %v", got)
	}
	if got := f.run(mk(`"photo"`, all(in("Nobody")))); len(got) != 0 {
		t.Errorf("unknown name: %v", got)
	}
	doc, err := smart.Parse([]byte(mk(`"photo"`, all(in("Ana"), in("Ben")))))
	if err != nil {
		t.Fatal(err)
	}
	if got := smart.Sentence(doc, smart.Names{}); got != "Photos · with Ana · with Ben" {
		t.Errorf("sentence = %q", got)
	}
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
