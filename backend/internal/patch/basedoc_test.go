// @file basedoc_test.go
// @description Tests the keyed merge of a base's document (concurrent keys, last writer per key, tombstones, orders) and the view locks, over HTTP and as pure functions.
package patch_test

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/patch"
	"drift/internal/testutil"
	"drift/internal/types"
)

const baseDoc = `{"version":1,"primaryField":"f_a","fields":{"f_a":{"id":"f_a","name":"Name","type":"text"},"f_b":{"id":"f_b","name":"Qty","type":"number"}},"fieldOrder":["f_a","f_b"],` +
	`"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid"},"v_2":{"id":"v_2","name":"Board","type":"kanban"}},"viewOrder":["v_1","v_2"],"autoSeq":3}`

type parsedBase struct {
	Fields       map[string]map[string]any `json:"fields"`
	Views        map[string]map[string]any `json:"views"`
	FieldOrder   []string                  `json:"fieldOrder"`
	ViewOrder    []string                  `json:"viewOrder"`
	DeletedViews []string                  `json:"deletedViews"`
	AutoSeq      float64                   `json:"autoSeq"`
	Primary      string                    `json:"primaryField"`
}

func apply(t *testing.T, doc string, bodies ...string) parsedBase {
	t.Helper()
	cur := json.RawMessage(doc)
	for _, b := range bodies {
		var body patch.BaseDocBody
		if err := json.Unmarshal([]byte(b), &body); err != nil {
			t.Fatal(err)
		}
		next, err := patch.ApplyBaseDoc(cur, body)
		if err != nil {
			t.Fatal(err)
		}
		cur = next
	}
	var out parsedBase
	if err := json.Unmarshal(cur, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestConcurrentPatchesToDifferentKeysBothSurvive(t *testing.T) {
	a := `{"fields":{"f_a":{"id":"f_a","name":"Title","type":"text"}}}`
	b := `{"views":{"v_1":{"id":"v_1","name":"Table","type":"grid"}}}`
	for _, order := range [][]string{{a, b}, {b, a}} {
		got := apply(t, baseDoc, order...)
		if got.Fields["f_a"]["name"] != "Title" || got.Views["v_1"]["name"] != "Table" {
			t.Fatalf("a concurrent edit was lost: %v %v", got.Fields["f_a"], got.Views["v_1"])
		}
		if got.Fields["f_b"]["name"] != "Qty" || got.Views["v_2"]["name"] != "Board" {
			t.Fatal("an untouched key changed")
		}
	}
}

func TestSameKeyIsLastWriterWins(t *testing.T) {
	got := apply(t, baseDoc,
		`{"views":{"v_1":{"id":"v_1","name":"First","type":"grid"}}}`,
		`{"views":{"v_1":{"id":"v_1","name":"Second","type":"grid"}}}`)
	if got.Views["v_1"]["name"] != "Second" {
		t.Fatalf("view = %v", got.Views["v_1"])
	}
}

func TestDeleteWinsOverEditOfAView(t *testing.T) {
	del := `{"deletedViews":["v_2"]}`
	edit := `{"views":{"v_2":{"id":"v_2","name":"Edited","type":"kanban"}}}`
	for _, order := range [][]string{{del, edit}, {edit, del}} {
		got := apply(t, baseDoc, order...)
		if _, has := got.Views["v_2"]; has {
			t.Fatalf("the deleted view came back: %v", got.Views["v_2"])
		}
		if !reflect.DeepEqual(got.ViewOrder, []string{"v_1"}) || !reflect.DeepEqual(got.DeletedViews, []string{"v_2"}) {
			t.Fatalf("order %v tombstones %v", got.ViewOrder, got.DeletedViews)
		}
	}
}

func TestFieldTombstoneIsFinal(t *testing.T) {
	got := apply(t, baseDoc,
		`{"fields":{"f_b":{"id":"f_b","name":"Qty","type":"number","deleted":true}}}`,
		`{"fields":{"f_b":{"id":"f_b","name":"Late edit","type":"number"}}}`)
	if got.Fields["f_b"]["deleted"] != true || got.Fields["f_b"]["name"] != "Qty" {
		t.Fatalf("a stale device brought the field back: %v", got.Fields["f_b"])
	}
	if !reflect.DeepEqual(got.FieldOrder, []string{"f_a"}) {
		t.Fatalf("field order = %v", got.FieldOrder)
	}
}

func TestConcurrentAddsKeepBothInTheOrders(t *testing.T) {
	got := apply(t, baseDoc,
		`{"fields":{"f_c":{"id":"f_c","name":"C","type":"text"}},"fieldOrder":["f_a","f_b","f_c"]}`,
		`{"fields":{"f_d":{"id":"f_d","name":"D","type":"text"}},"fieldOrder":["f_a","f_b","f_d"]}`)
	if len(got.FieldOrder) != 4 || got.FieldOrder[0] != "f_a" || got.FieldOrder[1] != "f_b" {
		t.Fatalf("field order = %v", got.FieldOrder)
	}
	// A reorder sent by one device keeps its relative order and the unknown id is appended.
	got = apply(t, baseDoc, `{"viewOrder":["v_2","v_1"]}`)
	if !reflect.DeepEqual(got.ViewOrder, []string{"v_2", "v_1"}) {
		t.Fatalf("view order = %v", got.ViewOrder)
	}
	got = apply(t, baseDoc, `{"viewOrder":["v_2"]}`)
	if !reflect.DeepEqual(got.ViewOrder, []string{"v_2", "v_1"}) {
		t.Fatalf("view order with a missing id = %v", got.ViewOrder)
	}
}

func TestTopLevelKeysAndAutoSeq(t *testing.T) {
	got := apply(t, baseDoc, `{"top":{"primaryField":"f_b","autoSeq":2,"description":"hi"}}`)
	if got.Primary != "f_b" || got.AutoSeq != 3 {
		t.Fatalf("primary %q autoSeq %v (autoSeq only grows)", got.Primary, got.AutoSeq)
	}
	got = apply(t, baseDoc, `{"top":{"autoSeq":9}}`)
	if got.AutoSeq != 9 {
		t.Fatalf("autoSeq = %v", got.AutoSeq)
	}
	var body patch.BaseDocBody
	_ = json.Unmarshal([]byte(`{"top":{"fields":{}}}`), &body)
	if _, err := patch.ApplyBaseDoc(json.RawMessage(baseDoc), body); err == nil {
		t.Error("a keyed map was set through top")
	}
	_ = json.Unmarshal([]byte(`{"views":{"bad id":{"type":"grid"}}}`), &body)
	if _, err := patch.ApplyBaseDoc(json.RawMessage(baseDoc), body); err == nil {
		t.Error("an invalid view id was accepted")
	}
}

func TestEnforceViewLocks(t *testing.T) {
	locked := `{"fields":{},"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid","locked":true,"lockedBy":"alice"}}}`
	cases := []struct {
		name, next, actor string
		admin, ok         bool
	}{
		{"unchanged", locked, "bob", false, true},
		{"edit", `{"fields":{},"views":{"v_1":{"id":"v_1","name":"Renamed","type":"grid","locked":true,"lockedBy":"alice"}}}`, "alice", false, false},
		{"delete", `{"fields":{},"views":{}}`, "alice", true, false},
		{"unlock by the locker", `{"fields":{},"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid"}}}`, "alice", false, true},
		{"unlock by an admin", `{"fields":{},"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid"}}}`, "carol", true, true},
		{"unlock by another member", `{"fields":{},"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid"}}}`, "bob", false, false},
		{"unlock and change", `{"fields":{},"views":{"v_1":{"id":"v_1","name":"Other","type":"grid"}}}`, "alice", false, false},
	}
	for _, c := range cases {
		_, err := patch.EnforceViewLocks(json.RawMessage(locked), json.RawMessage(c.next), c.actor, c.admin)
		if (err == nil) != c.ok {
			t.Errorf("%s: err = %v, want ok = %v", c.name, err, c.ok)
		}
	}
	// Locking stamps the caller, whatever the client wrote.
	next, err := patch.EnforceViewLocks(json.RawMessage(`{"views":{"v_1":{"type":"grid"}}}`), json.RawMessage(`{"views":{"v_1":{"type":"grid","locked":true,"lockedBy":"mallory"}}}`), "alice", false)
	if err != nil {
		t.Fatal(err)
	}
	var got parsedBase
	_ = json.Unmarshal(next, &got)
	if got.Views["v_1"]["lockedBy"] != "alice" {
		t.Errorf("lockedBy = %v", got.Views["v_1"]["lockedBy"])
	}
}

func (w *world) newBase(doc string) *core.Record {
	w.t.Helper()
	col, err := w.s.App.FindCollectionByNameOrId("items")
	if err != nil {
		w.t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("name", "Budget.dbase")
	rec.Set("type", types.TypeBase)
	rec.Set("doc", doc)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatalf("create base: %v", err)
	}
	return rec
}

func TestBaseDocPatchOverHTTP(t *testing.T) {
	w := newWorld(t)
	base := w.newBase(baseDoc)
	url := "/api/items/" + base.Id + "/basedoc"

	code, resp := w.call("PATCH", url, w.member, `{"views":{"v_1":{"id":"v_1","name":"Table","type":"grid"}}}`)
	if code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}
	if _, has := resp["doc"]; has {
		t.Error("the response carries the document")
	}
	code, _ = w.call("PATCH", url, w.member, `{"fields":{"f_c":{"id":"f_c","name":"C","type":"text"}},"fieldOrder":["f_a","f_b","f_c"]}`)
	if code != http.StatusOK {
		t.Fatalf("second patch = %d", code)
	}
	doc := w.doc(base.Id)
	var views map[string]map[string]any
	_ = json.Unmarshal(doc["views"], &views)
	if views["v_1"]["name"] != "Table" || views["v_2"]["name"] != "Board" {
		t.Errorf("views = %v", views)
	}
	if string(doc["fieldOrder"]) != `["f_a","f_b","f_c"]` {
		t.Errorf("fieldOrder = %s", doc["fieldOrder"])
	}

	if code, _ := w.call("PATCH", url, w.outsider, `{}`); code != http.StatusForbidden {
		t.Errorf("an outsider got %d", code)
	}
	if code, _ := w.call("PATCH", url, "", `{}`); code != http.StatusUnauthorized {
		t.Errorf("no token got %d", code)
	}
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "P.dpage", types.TypePage)
	if code, _ := w.call("PATCH", "/api/items/"+page.Id+"/basedoc", w.member, `{}`); code != http.StatusBadRequest {
		t.Errorf("a page got %d", code)
	}
	if code, _ := w.call("PATCH", url, w.member, `{"views":{"bad id":{"type":"grid"}}}`); code != http.StatusBadRequest {
		t.Errorf("a bad id got %d", code)
	}
}

func TestBaseDocPatchRefusesLockedViews(t *testing.T) {
	w := newWorld(t)
	other := testutil.CreateUser(t, w.s.App, "other@example.com")
	testutil.AddMember(t, w.s.App, w.ws, other, "member")
	admin := testutil.CreateUser(t, w.s.App, "admin@example.com")
	testutil.AddMember(t, w.s.App, w.ws, admin, "admin")
	otherToken, adminToken := testutil.Token(t, other), testutil.Token(t, admin)

	base := w.newBase(baseDoc)
	url := "/api/items/" + base.Id + "/basedoc"
	lock := `{"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid","locked":true}}}`
	if code, resp := w.call("PATCH", url, w.member, lock); code != http.StatusOK {
		t.Fatalf("lock = %d %v", code, resp)
	}
	var views map[string]map[string]any
	_ = json.Unmarshal(w.doc(base.Id)["views"], &views)
	if views["v_1"]["lockedBy"] == nil || views["v_1"]["lockedBy"] == "" {
		t.Fatalf("lockedBy not stamped: %v", views["v_1"])
	}

	edit := `{"views":{"v_1":{"id":"v_1","name":"Changed","type":"grid","locked":true}}}`
	if code, resp := w.call("PATCH", url, w.member, edit); code != http.StatusForbidden {
		t.Errorf("edit of a locked view = %d %v", code, resp)
	}
	if code, _ := w.call("PATCH", url, w.member, `{"deletedViews":["v_1"]}`); code != http.StatusForbidden {
		t.Errorf("delete of a locked view = %d", code)
	}
	unlock := `{"views":{"v_1":{"id":"v_1","name":"Grid","type":"grid"}}}`
	if code, _ := w.call("PATCH", url, otherToken, unlock); code != http.StatusForbidden {
		t.Errorf("unlock by another member = %d", code)
	}
	// Other views stay editable while one is locked.
	if code, _ := w.call("PATCH", url, otherToken, `{"views":{"v_2":{"id":"v_2","name":"Kanban","type":"kanban"}}}`); code != http.StatusOK {
		t.Errorf("edit of another view = %d", code)
	}
	if code, _ := w.call("PATCH", url, adminToken, unlock); code != http.StatusOK {
		t.Errorf("unlock by an admin = %d", code)
	}
	if code, _ := w.call("PATCH", url, otherToken, edit); code != http.StatusOK {
		t.Errorf("edit after the unlock = %d", code)
	}
}
