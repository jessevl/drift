// Ported from planneer@a73f6b2:backend/pagepreview/pagepreview.go
// @file preview.go
// @description Derives searchable body text and a structured block preview from a Yoopta page document.
// Used by: internal/items (derived fields on every save of a page).
package preview

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

type Leaf struct {
	Text      string `json:"text"`
	Bold      bool   `json:"bold,omitempty"`
	Italic    bool   `json:"italic,omitempty"`
	Underline bool   `json:"underline,omitempty"`
	Strike    bool   `json:"strike,omitempty"`
	Code      bool   `json:"code,omitempty"`
	Highlight any    `json:"highlight,omitempty"`
	Href      string `json:"href,omitempty"`
}

type Block struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Depth    int    `json:"depth"`
	Checked  bool   `json:"checked,omitempty"`
	Children []Leaf `json:"children"`
	// cells holds every cell of a table row, empty ones too, for BlockLines (the preview joins only the cells with text).
	cells [][]Leaf
}

type Derived struct {
	BodyText string
	Blocks   []Block
	Valid    bool
}

type rawBlock struct {
	ID    string       `json:"id"`
	Type  string       `json:"type"`
	Meta  rawMeta      `json:"meta"`
	Value []rawElement `json:"value"`
}

type rawMeta struct {
	Order int `json:"order"`
	Depth int `json:"depth"`
}

type rawElement struct {
	ID       string         `json:"id"`
	Type     string         `json:"type"`
	Props    map[string]any `json:"props"`
	Checked  bool           `json:"checked"`
	Children []any          `json:"children"`
}

func Derive(content string, maxBlocks int) Derived {
	return derive(content, maxBlocks, false)
}

// derive is Derive; with allTableRows every row of a table is a block of its own with all its cells (see BlockLines).
func derive(content string, maxBlocks int, allTableRows bool) Derived {
	orderedBlocks, ok := parseContent(content)
	if !ok {
		return Derived{}
	}

	previewBlocks := make([]Block, 0, min(maxBlocks, len(orderedBlocks)))
	var bodyBuilder strings.Builder

	for _, block := range orderedBlocks {
		blockType := normalizeBlockType(block.Type, "")
		depth := block.Meta.Depth

		if blockType == "divider" && maxBlocks > 0 && len(previewBlocks) < maxBlocks {
			previewBlocks = append(previewBlocks, Block{
				ID:       blockID(block.ID, "divider", len(previewBlocks)),
				Type:     "divider",
				Depth:    depth,
				Children: []Leaf{},
			})
			continue
		}

		// add takes one line of the page: its text joins the body text, and the first maxBlocks lines are the preview.
		add := func(id string, elementType string, bodyLeaves []Leaf, leaves []Leaf, checked bool) {
			hasText := false
			for _, leaf := range bodyLeaves {
				text := strings.TrimSpace(leaf.Text)
				if text == "" {
					continue
				}
				hasText = true
				if bodyBuilder.Len() > 0 {
					bodyBuilder.WriteByte(' ')
				}
				bodyBuilder.WriteString(text)
			}
			if maxBlocks <= 0 || len(previewBlocks) >= maxBlocks || (!hasText && elementType != "todo-list") {
				return
			}
			previewBlocks = append(previewBlocks, Block{ID: id, Type: elementType, Depth: depth, Checked: checked, Children: leaves})
		}

		for index, element := range block.Value {
			// A table is read a row at a time, each row one line with its cells apart, not all its text run together.
			if element.Type == "table" && allTableRows {
				for row, cells := range tableCells(element.Children) {
					previewBlocks = append(previewBlocks, Block{ID: fmt.Sprintf("%s-row-%d", blockID(element.ID, block.ID, index), row), Type: "table-row", Depth: depth, cells: cells})
				}
				continue
			}
			if element.Type == "table" {
				for row, cells := range tableRows(element.Children) {
					var body, leaves []Leaf
					for _, cell := range cells {
						if len(leaves) > 0 {
							leaves = append(leaves, Leaf{Text: cellSeparator})
						}
						body = append(body, cell...)
						leaves = append(leaves, cell...)
					}
					add(fmt.Sprintf("%s-row-%d", blockID(element.ID, block.ID, index), row), "paragraph", body, leaves, false)
				}
				continue
			}

			leaves := extractLeaves(element.Children, "")
			checked := element.Checked
			if checkedValue, ok := element.Props["checked"].(bool); ok {
				checked = checkedValue
			}
			add(blockID(element.ID, block.ID, index), normalizeBlockType(block.Type, element.Type), leaves, leaves, checked)
		}
	}

	if len(previewBlocks) == 0 {
		previewBlocks = nil
	}

	return Derived{
		BodyText: bodyBuilder.String(),
		Blocks:   previewBlocks,
		Valid:    true,
	}
}

// cellSeparator stands between the cells of a table row in the preview.
const cellSeparator = " · "

// tableRows returns the leaves of each non-empty cell of each row of a table element, row by row (rows with no text are left out).
func tableRows(rows []any) [][][]Leaf {
	var out [][][]Leaf
	for _, row := range rows {
		record, ok := row.(map[string]any)
		if !ok {
			continue
		}
		cells, _ := record["children"].([]any)
		var texts [][]Leaf
		for _, cell := range cells {
			cellRecord, ok := cell.(map[string]any)
			if !ok {
				continue
			}
			children, _ := cellRecord["children"].([]any)
			leaves := extractLeaves(children, "")
			if strings.TrimSpace(leafText(leaves)) != "" {
				texts = append(texts, leaves)
			}
		}
		if len(texts) > 0 {
			out = append(out, texts)
		}
	}
	return out
}

// tableCells returns the leaves of every cell of every row of a table element, empty cells and rows included.
func tableCells(rows []any) [][][]Leaf {
	var out [][][]Leaf
	for _, row := range rows {
		record, ok := row.(map[string]any)
		if !ok {
			continue
		}
		cells, _ := record["children"].([]any)
		texts := make([][]Leaf, 0, len(cells))
		for _, cell := range cells {
			cellRecord, _ := cell.(map[string]any)
			children, _ := cellRecord["children"].([]any)
			texts = append(texts, extractLeaves(children, ""))
		}
		out = append(out, texts)
	}
	return out
}

func leafText(leaves []Leaf) string {
	var b strings.Builder
	for _, leaf := range leaves {
		b.WriteString(leaf.Text)
	}
	return b.String()
}

func ExtractBodyText(content string) string {
	return Derive(content, 0).BodyText
}

func parseContent(content string) ([]rawBlock, bool) {
	if content == "" {
		return nil, false
	}

	var parsed map[string]rawBlock
	if err := json.Unmarshal([]byte(content), &parsed); err != nil {
		return nil, false
	}

	orderedBlocks := make([]rawBlock, 0, len(parsed))

	for key, block := range parsed {
		if key == "__rowLayout" {
			continue
		}
		if block.ID == "" {
			block.ID = key
		}
		orderedBlocks = append(orderedBlocks, block)
	}

	sort.Slice(orderedBlocks, func(i, j int) bool {
		return orderedBlocks[i].Meta.Order < orderedBlocks[j].Meta.Order
	})

	return orderedBlocks, true
}

func extractLeaves(nodes []any, inheritedHref string) []Leaf {
	if len(nodes) == 0 {
		return nil
	}

	leaves := make([]Leaf, 0, len(nodes))
	for _, node := range nodes {
		record, ok := node.(map[string]any)
		if !ok {
			continue
		}

		nextHref := inheritedHref
		for _, key := range []string{"href", "url", "link"} {
			if value, ok := record[key].(string); ok && value != "" {
				nextHref = value
				break
			}
		}

		if text, ok := record["text"].(string); ok {
			leaf := Leaf{Text: text, Href: nextHref}
			leaf.Bold = readBool(record, "bold")
			leaf.Italic = readBool(record, "italic")
			leaf.Underline = readBool(record, "underline")
			leaf.Strike = readBool(record, "strike")
			leaf.Code = readBool(record, "code")
			if highlight, ok := record["highlight"]; ok {
				leaf.Highlight = highlight
			}
			leaves = append(leaves, leaf)
			continue
		}

		if children, ok := record["children"].([]any); ok {
			leaves = append(leaves, extractLeaves(children, nextHref)...)
		}
	}

	if len(leaves) == 0 {
		return nil
	}

	return leaves
}

func normalizeBlockType(blockType string, elementType string) string {
	source := strings.ToLower(blockType + " " + elementType)

	switch {
	case strings.Contains(source, "headingone"), strings.Contains(source, "heading-one"):
		return "heading-one"
	case strings.Contains(source, "headingtwo"), strings.Contains(source, "heading-two"):
		return "heading-two"
	case strings.Contains(source, "headingthree"), strings.Contains(source, "heading-three"):
		return "heading-three"
	case strings.Contains(source, "blockquote"):
		return "blockquote"
	case strings.Contains(source, "callout"):
		return "callout"
	case strings.Contains(source, "code"):
		return "code"
	case strings.Contains(source, "divider"):
		return "divider"
	case strings.Contains(source, "bulleted"):
		return "bulleted-list"
	case strings.Contains(source, "numbered"):
		return "numbered-list"
	case strings.Contains(source, "todo"):
		return "todo-list"
	default:
		return "paragraph"
	}
}

func readBool(record map[string]any, key string) bool {
	value, ok := record[key].(bool)
	return ok && value
}

func blockID(primary string, fallback string, index int) string {
	if primary != "" {
		return primary
	}
	if fallback == "" {
		fallback = "preview"
	}
	return fmt.Sprintf("%s-preview-%d", fallback, index)
}

func min(a int, b int) int {
	if a < b {
		return a
	}
	return b
}
