// @file markdown.go
// @description Converts a page document (Yoopta blocks) to Markdown.
// Ported from planneer@a73f6b2:backend/export.go (buildPageMarkdown, yooptaToMarkdown, extractSlateText)
//
// Blocks are ordered by meta.order, then by block id so the output is deterministic. Block types the converter does
// not know contribute their text as a plain paragraph.
// Used by: download.go and the workspace export.
package export

import (
	"encoding/json"
	"sort"
	"strings"
)

// summaryText escapes what could end or open a tag inside <summary>.
var summaryText = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

// PageMarkdown renders a page: the title as a level-one heading, then the blocks. Embedded items are left out.
func PageMarkdown(title, doc string) string {
	return PageMarkdownWith(title, doc, nil)
}

// PageMarkdownWith renders a page and, through embeds, the items embedded in it: a link line, and a base's first rows.
func PageMarkdownWith(title, doc string, embeds EmbedLookup) string {
	var sb strings.Builder
	if title != "" {
		sb.WriteString("# " + title + "\n\n")
	}
	if doc != "" {
		sb.WriteString(yooptaToMarkdown(doc, embeds))
	}
	out := sb.String()
	if out != "" && !strings.HasSuffix(out, "\n") {
		out += "\n"
	}
	return out
}

func yooptaToMarkdown(contentJSON string, embeds EmbedLookup) string {
	var content map[string]any
	if err := json.Unmarshal([]byte(contentJSON), &content); err != nil {
		return ""
	}

	type block struct {
		id    string
		order int
		data  map[string]any
	}
	var blocks []block
	for id, v := range content {
		if b, ok := v.(map[string]any); ok {
			order := 0
			if meta, ok := b["meta"].(map[string]any); ok {
				if o, ok := meta["order"].(float64); ok {
					order = int(o)
				}
			}
			blocks = append(blocks, block{id: id, order: order, data: b})
		}
	}
	sort.Slice(blocks, func(i, j int) bool {
		if blocks[i].order != blocks[j].order {
			return blocks[i].order < blocks[j].order
		}
		return blocks[i].id < blocks[j].id
	})

	var lines []string
	// The depths of the toggles whose body is being written: a toggle is a <details> element, its body the deeper blocks after it.
	var details []int
	for _, b := range blocks {
		blockType, _ := b.data["type"].(string)
		value, _ := b.data["value"].([]any)

		depth := 0
		if meta, ok := b.data["meta"].(map[string]any); ok {
			if d, ok := meta["depth"].(float64); ok {
				depth = int(d)
			}
		}
		for len(details) > 0 && depth <= details[len(details)-1] {
			lines = append(lines, "</details>")
			details = details[:len(details)-1]
		}
		// A list inside a toggle is indented from the toggle's body, not from the page.
		listDepth := depth - len(details)
		if listDepth < 0 {
			listDepth = 0
		}
		indent := strings.Repeat("  ", listDepth)
		text := extractSlateText(value)

		switch blockType {
		case "HeadingOne":
			lines = append(lines, "# "+text)
		case "HeadingTwo":
			lines = append(lines, "## "+text)
		case "HeadingThree":
			lines = append(lines, "### "+text)
		case "Paragraph":
			lines = append(lines, text)
		case "BulletedList":
			lines = append(lines, indent+"- "+text)
		case "NumberedList":
			lines = append(lines, indent+"1. "+text)
		case "TodoList":
			checked := "[ ]"
			if len(value) > 0 {
				if first, ok := value[0].(map[string]any); ok {
					if props, ok := first["props"].(map[string]any); ok {
						if c, ok := props["checked"].(bool); ok && c {
							checked = "[x]"
						}
					}
				}
			}
			lines = append(lines, indent+"- "+checked+" "+text)
		case "Blockquote":
			lines = append(lines, "> "+text)
		case "Toggle":
			lines = append(lines, "<details>\n<summary>"+summaryText.Replace(text)+"</summary>")
			details = append(details, depth)
		case "Code":
			lines = append(lines, codeFence(value))
		case "Divider":
			lines = append(lines, "---")
		case "AdvancedTable": // the table block (its stored name is older than the simple table)
			if table := tableMarkdown(value); table != "" {
				lines = append(lines, table)
			}
		case "ItemEmbed":
			if line := embedMarkdown(value, embeds); line != "" {
				lines = append(lines, line)
			}
		default:
			if text != "" {
				lines = append(lines, text)
			}
		}
	}
	for range details {
		lines = append(lines, "</details>")
	}
	return strings.Join(lines, "\n\n")
}

// extractSlateText joins the text leaves of a Slate value, applying inline formatting. Inline links keep their text and
// their address: `[Quotes](/i/<id>)`.
func extractSlateText(value []any) string {
	var parts []string
	for _, node := range value {
		n, ok := node.(map[string]any)
		if !ok {
			continue
		}
		children, ok := n["children"].([]any)
		if !ok {
			continue
		}
		parts = append(parts, inlineMarkdown(children))
	}
	return strings.Join(parts, "")
}

// inlineMarkdown renders the leaves and inline elements of one block.
func inlineMarkdown(children []any) string {
	var out strings.Builder
	for _, child := range children {
		c, ok := child.(map[string]any)
		if !ok {
			continue
		}
		if kind, _ := c["type"].(string); kind == "link" {
			inner, _ := c["children"].([]any)
			label := inlineMarkdown(inner)
			props, _ := c["props"].(map[string]any)
			url, _ := props["url"].(string)
			if url == "" {
				out.WriteString(label)
				continue
			}
			label = strings.ReplaceAll(strings.ReplaceAll(label, "[", "\\["), "]", "\\]")
			url = strings.NewReplacer(" ", "%20", "(", "%28", ")", "%29").Replace(url)
			out.WriteString("[" + label + "](" + url + ")")
			continue
		}
		text, ok := c["text"].(string)
		if !ok {
			continue
		}
		if bold, _ := c["bold"].(bool); bold {
			text = "**" + text + "**"
		}
		if italic, _ := c["italic"].(bool); italic {
			text = "*" + text + "*"
		}
		if code, _ := c["code"].(bool); code {
			text = "`" + text + "`"
		}
		if strike, _ := c["strikethrough"].(bool); strike {
			text = "~~" + text + "~~"
		}
		out.WriteString(text)
	}
	return out.String()
}

// tableMarkdown renders the table of a table block as a GitHub-flavoured table. The header row is the first row when
// the table has one; GFM needs a header, so a table without one gets an empty one.
func tableMarkdown(value []any) string {
	if len(value) == 0 {
		return ""
	}
	table, _ := value[0].(map[string]any)
	props, _ := table["props"].(map[string]any)
	headerRow, _ := props["headerRow"].(bool)
	var rows [][]string
	children, _ := table["children"].([]any)
	for _, r := range children {
		row, _ := r.(map[string]any)
		cells, _ := row["children"].([]any)
		out := make([]string, len(cells))
		for i, c := range cells {
			out[i] = extractSlateText([]any{c})
		}
		rows = append(rows, out)
	}
	return gfmTable(rows, headerRow)
}

// gfmTable renders rows as a GFM table; with header the first row is the header, else the header is empty.
func gfmTable(rows [][]string, header bool) string {
	width := 0
	for _, r := range rows {
		if len(r) > width {
			width = len(r)
		}
	}
	if width == 0 {
		return ""
	}
	cell := func(text string) string {
		return strings.ReplaceAll(strings.ReplaceAll(strings.ReplaceAll(text, "|", "\\|"), "\r\n", "<br>"), "\n", "<br>")
	}
	line := func(r []string) string {
		cells := make([]string, width)
		for i := range cells {
			if i < len(r) {
				cells[i] = cell(r[i])
			}
		}
		return "| " + strings.Join(cells, " | ") + " |"
	}
	head, body := []string{}, rows
	if header {
		head, body = rows[0], rows[1:]
	}
	sep := make([]string, width)
	for i := range sep {
		sep[i] = "---"
	}
	out := []string{line(head), "| " + strings.Join(sep, " | ") + " |"}
	for _, r := range body {
		out = append(out, line(r))
	}
	return strings.Join(out, "\n")
}

// embedMarkdown renders an embedded item as a link line, plus a table of its first rows for a base. Without a lookup,
// or for an item that is gone, it renders nothing.
func embedMarkdown(value []any, embeds EmbedLookup) string {
	if embeds == nil || len(value) == 0 {
		return ""
	}
	element, _ := value[0].(map[string]any)
	props, _ := element["props"].(map[string]any)
	id, _ := props["itemId"].(string)
	if id == "" {
		return ""
	}
	embed, ok := embeds(id)
	if !ok {
		return ""
	}
	name := strings.NewReplacer("[", "\\[", "]", "\\]").Replace(embed.Name)
	out := "[" + name + "](drift://item/" + id + ")"
	if len(embed.Rows) > 1 {
		out += "\n\n" + gfmTable(embed.Rows, true)
	}
	return out
}

// codeFence writes a code block as a Markdown fence: the raw text (no marks, line breaks and spaces kept), the language
// the block is labelled with, and a fence longer than any run of backticks inside the code.
func codeFence(value []any) string {
	language := ""
	var raw strings.Builder
	for _, node := range value {
		n, ok := node.(map[string]any)
		if !ok {
			continue
		}
		if props, ok := n["props"].(map[string]any); ok {
			if l, ok := props["language"].(string); ok {
				language = strings.TrimSpace(l)
			}
		}
		children, _ := n["children"].([]any)
		for _, child := range children {
			if c, ok := child.(map[string]any); ok {
				if text, ok := c["text"].(string); ok {
					raw.WriteString(text)
				}
			}
		}
	}
	code := raw.String()
	fence := "```"
	for strings.Contains(code, fence) {
		fence += "`"
	}
	return fence + language + "\n" + code + "\n" + fence
}
