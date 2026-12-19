// Ported from planneer@a73f6b2:backend/pagepreview/pagepreview_test.go
// @file preview_test.go
// @description Tests block extraction (formatting preserved), body text concatenation in document order, and tables read one row per line with their cells apart.
package preview

import "testing"

func TestExtractBlocksPreservesFormatting(t *testing.T) {
	content := `{
		"block-1": {
			"id": "block-1",
			"type": "HeadingOne",
			"meta": { "order": 0, "depth": 0 },
			"value": [
				{
					"id": "heading-1",
					"type": "heading-one",
					"children": [
						{ "text": "Important", "bold": true },
						{ "text": " title" }
					]
				}
			]
		},
		"block-2": {
			"id": "block-2",
			"type": "TodoList",
			"meta": { "order": 1, "depth": 1 },
			"value": [
				{
					"id": "todo-1",
					"type": "todo-list",
					"props": { "checked": true },
					"children": [{ "text": "Ship preview field" }]
				}
			]
		}
	}`

	blocks := Derive(content, 4).Blocks
	if len(blocks) != 2 {
		t.Fatalf("expected 2 preview blocks, got %d", len(blocks))
	}
	if blocks[0].Type != "heading-one" {
		t.Fatalf("expected heading-one, got %s", blocks[0].Type)
	}
	if !blocks[0].Children[0].Bold {
		t.Fatal("expected first heading leaf to preserve bold formatting")
	}
	if blocks[1].Type != "todo-list" || !blocks[1].Checked {
		t.Fatal("expected checked todo preview block")
	}
}

func TestExtractBodyTextConcatenatesDocumentOrder(t *testing.T) {
	content := `{
		"b": {
			"id": "b",
			"type": "Paragraph",
			"meta": { "order": 1 },
			"value": [{ "children": [{ "text": "Second" }] }]
		},
		"a": {
			"id": "a",
			"type": "Paragraph",
			"meta": { "order": 0 },
			"value": [{ "children": [{ "text": "First" }] }]
		}
	}`

	if got := ExtractBodyText(content); got != "First Second" {
		t.Fatalf("expected ordered body text, got %q", got)
	}
}

func TestTableRowsAreLinesWithTheirCellsApart(t *testing.T) {
	content := `{
		"p": {"id": "p", "type": "Paragraph", "meta": {"order": 0, "depth": 0}, "value": [{"id": "e", "type": "paragraph", "children": [{"text": "Before"}]}]},
		"t": {"id": "t", "type": "AdvancedTable", "meta": {"order": 1, "depth": 0}, "value": [{"id": "tt", "type": "table", "children": [
			{"id": "r1", "type": "table-row", "children": [
				{"id": "c1", "type": "table-data-cell", "children": [{"text": "Column header 1"}]},
				{"id": "c2", "type": "table-data-cell", "children": [{"text": "Column "}, {"text": "header 2", "bold": true}]},
				{"id": "c3", "type": "table-data-cell", "children": [{"text": ""}]}
			]},
			{"id": "r2", "type": "table-row", "children": [
				{"id": "c4", "type": "table-data-cell", "children": [{"text": "a"}]},
				{"id": "c5", "type": "table-data-cell", "children": [{"text": "b"}]}
			]}
		]}]}
	}`
	derived := Derive(content, 10)
	var lines []string
	for _, block := range derived.Blocks {
		var text string
		for _, leaf := range block.Children {
			text += leaf.Text
		}
		lines = append(lines, block.Type+": "+text)
	}
	want := []string{"paragraph: Before", "paragraph: Column header 1 · Column header 2", "paragraph: a · b"}
	if len(lines) != len(want) {
		t.Fatalf("blocks = %q, want %q", lines, want)
	}
	for i := range want {
		if lines[i] != want[i] {
			t.Fatalf("blocks = %q, want %q", lines, want)
		}
	}
	if derived.BodyText != "Before Column header 1 Column header 2 a b" {
		t.Fatalf("body text = %q", derived.BodyText)
	}
	// The bold mark of a cell's text is kept.
	if leaf := derived.Blocks[1].Children[3]; leaf.Text != "header 2" || !leaf.Bold {
		t.Fatalf("leaf = %+v", leaf)
	}
}
