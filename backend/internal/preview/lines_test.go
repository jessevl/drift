// @file lines_test.go
// @description The compare text of a page: a table reads as table rows with every cell in its column, empty ones kept.
package preview

import (
	"reflect"
	"testing"
)

func TestBlockLinesKeepTableColumns(t *testing.T) {
	content := `{
		"p": {"id": "p", "type": "Paragraph", "meta": {"order": 0, "depth": 0}, "value": [{"id": "e", "type": "paragraph", "children": [{"text": "Before"}]}]},
		"t": {"id": "t", "type": "AdvancedTable", "meta": {"order": 1, "depth": 0}, "value": [{"id": "tt", "type": "table", "children": [
			{"id": "r1", "type": "table-row", "children": [
				{"id": "c1", "type": "table-data-cell", "children": [{"text": "Cell one"}]},
				{"id": "c2", "type": "table-data-cell", "children": [{"text": ""}]},
				{"id": "c3", "type": "table-data-cell", "children": [{"text": "Changed "}, {"text": "later", "bold": true}]}
			]},
			{"id": "r2", "type": "table-row", "children": [
				{"id": "c4", "type": "table-data-cell", "children": [{"text": ""}]},
				{"id": "c5", "type": "table-data-cell", "children": [{"text": ""}]},
				{"id": "c6", "type": "table-data-cell", "children": [{"text": ""}]}
			]},
			{"id": "r3", "type": "table-row", "children": [
				{"id": "c7", "type": "table-data-cell", "children": [{"text": "a|b"}]},
				{"id": "c8", "type": "table-data-cell", "children": [{"text": "two"}]},
				{"id": "c9", "type": "table-data-cell", "children": [{"text": ""}]}
			]}
		]}]},
		"q": {"id": "q", "type": "Paragraph", "meta": {"order": 2, "depth": 0}, "value": [{"id": "f", "type": "paragraph", "children": [{"text": "After"}]}]}
	}`
	got := BlockLines(content)
	want := []string{"Before", "| Cell one |  | Changed later |", "|  |  |  |", `| a\|b | two |  |`, "After"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("lines = %q, want %q", got, want)
	}
}
