// @file whiteboard_test.go
// @description Table-driven tests of the whiteboard element merge: version order, nonce tie-break, tombstones, convergence.
package patch

import (
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
)

func el(id string, version, nonce int, deleted bool, text string) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"id":%q,"type":"text","version":%d,"versionNonce":%d,"isDeleted":%t,"text":%q}`, id, version, nonce, deleted, text))
}

func docOf(elements map[string]json.RawMessage) json.RawMessage {
	b, _ := json.Marshal(map[string]any{"elements": elements, "appState": map[string]any{}, "files": map[string]any{}})
	return b
}

// textsOf returns id -> "text/deleted" of the merged document.
func textsOf(t *testing.T, doc json.RawMessage) map[string]string {
	t.Helper()
	var d struct {
		Elements map[string]struct {
			Text      string `json:"text"`
			IsDeleted bool   `json:"isDeleted"`
			Version   int    `json:"version"`
		} `json:"elements"`
	}
	if err := json.Unmarshal(doc, &d); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for id, e := range d.Elements {
		out[id] = fmt.Sprintf("%s/%t/v%d", e.Text, e.IsDeleted, e.Version)
	}
	return out
}

func TestElementMerge(t *testing.T) {
	cases := []struct {
		name     string
		stored   map[string]json.RawMessage
		incoming map[string]json.RawMessage
		deleted  []string
		want     map[string]string
	}{
		{"new element is added", nil, map[string]json.RawMessage{"a": el("a", 1, 5, false, "new")},
			nil, map[string]string{"a": "new/false/v1"}},
		{"higher version wins", map[string]json.RawMessage{"a": el("a", 1, 5, false, "old")},
			map[string]json.RawMessage{"a": el("a", 2, 9, false, "new")}, nil, map[string]string{"a": "new/false/v2"}},
		{"lower version loses", map[string]json.RawMessage{"a": el("a", 3, 5, false, "kept")},
			map[string]json.RawMessage{"a": el("a", 2, 1, false, "stale")}, nil, map[string]string{"a": "kept/false/v3"}},
		{"equal version: lower nonce wins", map[string]json.RawMessage{"a": el("a", 2, 7, false, "stored")},
			map[string]json.RawMessage{"a": el("a", 2, 3, false, "incoming")}, nil, map[string]string{"a": "incoming/false/v2"}},
		{"equal version: higher nonce loses", map[string]json.RawMessage{"a": el("a", 2, 3, false, "stored")},
			map[string]json.RawMessage{"a": el("a", 2, 7, false, "incoming")}, nil, map[string]string{"a": "stored/false/v2"}},
		{"identical version and nonce keeps the stored element", map[string]json.RawMessage{"a": el("a", 2, 3, false, "stored")},
			map[string]json.RawMessage{"a": el("a", 2, 3, false, "incoming")}, nil, map[string]string{"a": "stored/false/v2"}},
		{"tombstone with a higher version beats an older element", map[string]json.RawMessage{"a": el("a", 1, 5, false, "alive")},
			map[string]json.RawMessage{"a": el("a", 2, 5, true, "alive")}, nil, map[string]string{"a": "alive/true/v2"}},
		{"older element does not resurrect a tombstone", map[string]json.RawMessage{"a": el("a", 4, 5, true, "gone")},
			map[string]json.RawMessage{"a": el("a", 3, 1, false, "back")}, nil, map[string]string{"a": "gone/true/v4"}},
		{"deleted list makes a tombstone and keeps the version", map[string]json.RawMessage{"a": el("a", 6, 5, false, "x")},
			nil, []string{"a"}, map[string]string{"a": "x/true/v6"}},
		{"deleted list for an unknown element leaves a bare tombstone", nil, nil, []string{"z"}, map[string]string{"z": "/true/v0"}},
		{"untouched elements stay", map[string]json.RawMessage{"a": el("a", 1, 1, false, "a"), "b": el("b", 1, 1, false, "b")},
			map[string]json.RawMessage{"a": el("a", 2, 1, false, "a2")}, nil, map[string]string{"a": "a2/false/v2", "b": "b/false/v1"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			out, err := ApplyElements(docOf(c.stored), ElementsBody{Elements: c.incoming, Deleted: c.deleted})
			if err != nil {
				t.Fatal(err)
			}
			if got := textsOf(t, out); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %v, want %v", got, c.want)
			}
		})
	}
}

func TestElementPatchesConvergeInAnyOrder(t *testing.T) {
	patches := []ElementsBody{
		{Elements: map[string]json.RawMessage{"a": el("a", 1, 9, false, "one"), "b": el("b", 1, 2, false, "b1")}},
		{Elements: map[string]json.RawMessage{"a": el("a", 2, 4, false, "two-x")}},
		{Elements: map[string]json.RawMessage{"a": el("a", 2, 3, false, "two-y"), "c": el("c", 5, 5, false, "c")}},
		{Elements: map[string]json.RawMessage{"b": el("b", 2, 1, true, "b1")}},
		{Elements: map[string]json.RawMessage{"b": el("b", 1, 1, false, "late")}},
	}
	var reference map[string]string
	for _, order := range permutations(len(patches)) {
		doc := docOf(nil)
		for _, i := range order {
			var err error
			if doc, err = ApplyElements(doc, patches[i]); err != nil {
				t.Fatal(err)
			}
		}
		got := textsOf(t, doc)
		if reference == nil {
			reference = got
			continue
		}
		if !reflect.DeepEqual(got, reference) {
			t.Fatalf("order %v gives %v, want %v", order, got, reference)
		}
	}
	want := map[string]string{"a": "two-y/false/v2", "b": "b1/true/v2", "c": "c/false/v5"}
	if !reflect.DeepEqual(reference, want) {
		t.Fatalf("converged to %v, want %v", reference, want)
	}
}

func permutations(n int) [][]int {
	var out [][]int
	var rec func(cur []int, used []bool)
	rec = func(cur []int, used []bool) {
		if len(cur) == n {
			out = append(out, append([]int(nil), cur...))
			return
		}
		for i := 0; i < n; i++ {
			if !used[i] {
				used[i] = true
				rec(append(cur, i), used)
				used[i] = false
			}
		}
	}
	rec(nil, make([]bool, n))
	return out
}

func TestAppStateIsReplacedOnlyWhenSent(t *testing.T) {
	doc := docOf(nil)
	out, err := ApplyElements(doc, ElementsBody{AppState: json.RawMessage(`{"zoom":2}`)})
	if err != nil {
		t.Fatal(err)
	}
	out, err = ApplyElements(out, ElementsBody{Elements: map[string]json.RawMessage{"a": el("a", 1, 1, false, "x")}})
	if err != nil {
		t.Fatal(err)
	}
	var d struct {
		AppState map[string]any `json:"appState"`
	}
	_ = json.Unmarshal(out, &d)
	if d.AppState["zoom"] != float64(2) {
		t.Fatalf("appState = %v", d.AppState)
	}
}

func TestMalformedStoredDocumentIsAnError(t *testing.T) {
	if _, err := ApplyElements(json.RawMessage(`[1]`), ElementsBody{}); err == nil {
		t.Fatal("array document accepted")
	}
	if _, err := ApplyPage(json.RawMessage(`[1]`), PageBody{}); err == nil {
		t.Fatal("array page accepted")
	}
}
