// @file page_test.go
// @description Tests applying page patches: blocks, order, deletion, and advanced-table rows and meta.
package patch

import (
	"encoding/json"
	"reflect"
	"testing"
)

func decode(t *testing.T, raw json.RawMessage) map[string]map[string]any {
	t.Helper()
	var out map[string]map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func block(text string, order int) json.RawMessage {
	b, _ := json.Marshal(map[string]any{"type": "Paragraph", "value": []any{map[string]any{"children": []any{map[string]any{"text": text}}}}, "meta": map[string]any{"order": order}})
	return b
}

func table(rows ...string) json.RawMessage {
	children := []any{}
	for _, id := range rows {
		children = append(children, map[string]any{"id": id, "type": "table-row", "children": []any{}})
	}
	b, _ := json.Marshal(map[string]any{"type": "AdvancedTable", "value": []any{map[string]any{"id": "el", "type": "advanced-table", "props": map[string]any{"cols": 1}, "children": children}}, "meta": map[string]any{"order": 3}})
	return b
}

func rowIDs(t *testing.T, doc json.RawMessage, tableID string) []string {
	t.Helper()
	tbl := decode(t, doc)[tableID]
	element := tbl["value"].([]any)[0].(map[string]any)
	var ids []string
	for _, c := range element["children"].([]any) {
		ids = append(ids, c.(map[string]any)["id"].(string))
	}
	return ids
}

func TestApplyPageBlocksOrderAndDeletion(t *testing.T) {
	doc, err := ApplyPage(nil, PageBody{Blocks: map[string]json.RawMessage{"a": block("A", 0), "b": block("B", 1)}})
	if err != nil {
		t.Fatal(err)
	}
	if got := decode(t, doc); len(got) != 2 {
		t.Fatalf("blocks = %v", got)
	}

	doc, err = ApplyPage(doc, PageBody{Blocks: map[string]json.RawMessage{"b": block("B2", 1), "c": block("C", 2)}, BlockOrders: map[string]int{"a": 5, "missing": 1}})
	if err != nil {
		t.Fatal(err)
	}
	got := decode(t, doc)
	if len(got) != 3 || got["a"]["meta"].(map[string]any)["order"] != float64(5) {
		t.Fatalf("after reorder: %v", got)
	}
	if text := got["b"]["value"].([]any)[0].(map[string]any)["children"].([]any)[0].(map[string]any)["text"]; text != "B2" {
		t.Fatalf("b = %v", text)
	}

	doc, err = ApplyPage(doc, PageBody{Deleted: []string{"a", "nope"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := decode(t, doc); len(got) != 2 || got["a"] != nil {
		t.Fatalf("after delete: %v", got)
	}
}

func TestApplyPageOrderOnlyAddsMetaWhenMissing(t *testing.T) {
	doc, _ := ApplyPage(nil, PageBody{Blocks: map[string]json.RawMessage{"a": json.RawMessage(`{"type":"Paragraph","value":[]}`)}})
	doc, _ = ApplyPage(doc, PageBody{BlockOrders: map[string]int{"a": 2}})
	if decode(t, doc)["a"]["meta"].(map[string]any)["order"] != float64(2) {
		t.Fatalf("doc = %s", doc)
	}
}

func TestApplyPageTableRowsAndMeta(t *testing.T) {
	doc, err := ApplyPage(nil, PageBody{Blocks: map[string]json.RawMessage{"t": table("r1")}})
	if err != nil {
		t.Fatal(err)
	}

	row := json.RawMessage(`{"id":"r2","type":"table-row","children":[{"text":"new"}]}`)
	doc, _ = ApplyPage(doc, PageBody{Blocks: map[string]json.RawMessage{"t:row:r2": row}})
	if got := rowIDs(t, doc, "t"); !reflect.DeepEqual(got, []string{"r1", "r2"}) {
		t.Fatalf("rows after add = %v", got)
	}

	replaced := json.RawMessage(`{"id":"r1","type":"table-row","children":[{"text":"changed"}]}`)
	doc, _ = ApplyPage(doc, PageBody{Blocks: map[string]json.RawMessage{"t:row:r1": replaced}})
	if got := rowIDs(t, doc, "t"); !reflect.DeepEqual(got, []string{"r1", "r2"}) {
		t.Fatalf("rows after replace = %v", got)
	}
	first := decode(t, doc)["t"]["value"].([]any)[0].(map[string]any)["children"].([]any)[0].(map[string]any)
	if first["children"].([]any)[0].(map[string]any)["text"] != "changed" {
		t.Fatalf("row r1 = %v", first)
	}

	doc, _ = ApplyPage(doc, PageBody{Blocks: map[string]json.RawMessage{"t:meta": json.RawMessage(`{"cols":4}`)}})
	props := decode(t, doc)["t"]["value"].([]any)[0].(map[string]any)["props"].(map[string]any)
	if props["cols"] != float64(4) {
		t.Fatalf("props = %v", props)
	}

	doc, _ = ApplyPage(doc, PageBody{Deleted: []string{"t:row:r1"}})
	if got := rowIDs(t, doc, "t"); !reflect.DeepEqual(got, []string{"r2"}) {
		t.Fatalf("rows after delete = %v", got)
	}

	// Parts of a table that does not exist are ignored, not turned into blocks.
	doc, _ = ApplyPage(doc, PageBody{Blocks: map[string]json.RawMessage{"ghost:row:x": row, "ghost:meta": json.RawMessage(`{}`)}})
	if got := decode(t, doc); len(got) != 1 {
		t.Fatalf("blocks = %v", got)
	}
}
