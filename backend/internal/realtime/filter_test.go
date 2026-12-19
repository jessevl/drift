// @file filter_test.go
// @description Unit tests of the pure realtime filter: stripped fields, dropped messages, injected block ids.
package realtime

import (
	"encoding/json"
	"reflect"
	"sort"
	"testing"

	"drift/internal/patch"
)

func message(record map[string]any) []byte {
	record["collectionName"] = "items"
	b, _ := json.Marshal(map[string]any{"action": "update", "record": record})
	return b
}

func decode(t *testing.T, b []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("%s: %v", b, err)
	}
	return m
}

func TestFilterStripsHeavyFields(t *testing.T) {
	in := message(map[string]any{"id": "p1", "type": "page", "name": "A.dpage", "doc": map[string]any{"b": 1}, "docText": "text", "previewStructured": []any{1}})
	out, keep := Filter(in, nil)
	if !keep {
		t.Fatal("page message dropped")
	}
	record := decode(t, out)["record"].(map[string]any)
	for _, f := range []string{"doc", "docText", "previewStructured"} {
		if _, has := record[f]; has {
			t.Errorf("%s survived", f)
		}
	}
	if record["name"] != "A.dpage" || decode(t, out)["action"] != "update" {
		t.Errorf("other fields changed: %s", out)
	}
}

func TestFilterDropsFilesAndLazyFolders(t *testing.T) {
	cases := []struct {
		name   string
		record map[string]any
		keep   bool
	}{
		{"file", map[string]any{"id": "f", "type": "file"}, false},
		{"folder without native items", map[string]any{"id": "d", "type": "folder", "nativeCount": 0}, false},
		{"folder with native items", map[string]any{"id": "d", "type": "folder", "nativeCount": 3}, true},
		{"folder without the field", map[string]any{"id": "d", "type": "folder"}, true},
		{"page", map[string]any{"id": "p", "type": "page", "nativeCount": 0}, true},
		{"tasks", map[string]any{"id": "t", "type": "tasks"}, true},
		{"whiteboard", map[string]any{"id": "w", "type": "whiteboard"}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, keep := Filter(message(c.record), nil); keep != c.keep {
				t.Fatalf("keep = %v, want %v", keep, c.keep)
			}
		})
	}
}

func TestFilterLeavesOtherMessagesAlone(t *testing.T) {
	for _, in := range [][]byte{
		[]byte(`{"action":"update","record":{"id":"x","collectionName":"tasks","doc":1}}`),
		[]byte(`{"folder":"abc","changed":3}`),
		[]byte(`{"clientId":"c"}`),
		[]byte(`not json "collectionName":"items"`),
	} {
		out, keep := Filter(in, nil)
		if !keep || string(out) != string(in) {
			t.Errorf("%s -> %s, keep %v", in, out, keep)
		}
	}
}

func TestFilterInjectsPendingPatch(t *testing.T) {
	lookup := func(id string) (patch.PendingPatchData, bool) {
		if id != "p1" {
			return patch.PendingPatchData{}, false
		}
		return patch.PendingPatchData{
			ChangedBlocks: map[string]json.RawMessage{"a": json.RawMessage(`{"big":true}`), "b": json.RawMessage(`{}`)},
			DeletedBlocks: []string{"z"},
			BlockOrders:   map[string]int{"a": 2},
		}, true
	}
	out, _ := Filter(message(map[string]any{"id": "p1", "type": "page", "doc": 1}), lookup)
	m := decode(t, out)
	ids := []string{}
	for _, v := range m["changedBlockIds"].([]any) {
		ids = append(ids, v.(string))
	}
	sort.Strings(ids)
	if !reflect.DeepEqual(ids, []string{"a", "b"}) {
		t.Errorf("changedBlockIds = %v", ids)
	}
	if _, has := m["changedBlocks"]; has {
		t.Error("block contents were broadcast")
	}
	if !reflect.DeepEqual(m["deletedBlocks"], []any{"z"}) || m["blockOrders"].(map[string]any)["a"] != float64(2) {
		t.Errorf("message = %v", m)
	}

	out, _ = Filter(message(map[string]any{"id": "other", "type": "page"}), lookup)
	if _, has := decode(t, out)["changedBlockIds"]; has {
		t.Error("ids injected for a page without a pending patch")
	}
}
