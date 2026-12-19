// @file lines.go
// @description Plain text of a page, one block per line with a marker for its type (`# `, `- `, `[ ] `...), for comparing two versions of a page. A table is one line per row with its cells between `|`, empty cells kept, so its columns line up in the comparison.
// Used by: internal/versions (GET /api/items/{id}/versions/{vid}/text).
//
// It reads the same blocks as Derive, so what a diff shows is what search indexes. Nested blocks are indented two
// spaces per level so a changed indent shows up as a changed line.
package preview

import "strings"

// markers maps a normalized block type to the prefix of its line.
var markers = map[string]string{
	"heading-one":   "# ",
	"heading-two":   "## ",
	"heading-three": "### ",
	"blockquote":    "> ",
	"callout":       "! ",
	"code":          "` ",
	"bulleted-list": "- ",
	"numbered-list": "1. ",
}

// BlockLines returns one line per text block of the page document. An invalid or empty document has no lines.
func BlockLines(doc string) []string {
	derived := derive(doc, 1<<20, true)
	lines := make([]string, 0, len(derived.Blocks))
	for _, b := range derived.Blocks {
		prefix := strings.Repeat("  ", b.Depth)
		switch b.Type {
		case "table-row":
			cells := make([]string, len(b.cells))
			for i, cell := range b.cells {
				cells[i] = strings.ReplaceAll(strings.ReplaceAll(leafText(cell), "\n", " "), "|", `\|`)
			}
			lines = append(lines, prefix+"| "+strings.Join(cells, " | ")+" |")
			continue
		case "divider":
			lines = append(lines, prefix+"---")
			continue
		case "todo-list":
			if b.Checked {
				prefix += "[x] "
			} else {
				prefix += "[ ] "
			}
		default:
			prefix += markers[b.Type]
		}
		var text strings.Builder
		for _, leaf := range b.Children {
			text.WriteString(leaf.Text)
		}
		lines = append(lines, prefix+strings.ReplaceAll(text.String(), "\n", " "))
	}
	return lines
}
