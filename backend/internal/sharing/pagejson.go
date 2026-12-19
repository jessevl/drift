// @file pagejson.go
// @description Turns a page document (Yoopta blocks) into the flat, display-only block list the public share page renders without the editor.
// Used by: public.go (GET /api/public/s/{token}/items/{id}/page).
//
// The output holds text runs, never HTML, so the page needs no sanitizer. Images become URLs of the link's own asset endpoint;
// embedded items and internal links name their target only when it lies inside the share, so a page cannot be used to learn
// the names of items the link does not cover.
package sharing

import (
	"encoding/json"
	"sort"
	"strings"
)

// Run is a stretch of text with the same formatting.
type Run struct {
	Text      string `json:"text"`
	Bold      bool   `json:"bold,omitempty"`
	Italic    bool   `json:"italic,omitempty"`
	Underline bool   `json:"underline,omitempty"`
	Strike    bool   `json:"strike,omitempty"`
	Code      bool   `json:"code,omitempty"`
	// Href is an http(s) or mailto link target.
	Href string `json:"href,omitempty"`
	// Item is the id of a linked item inside the share.
	Item string `json:"item,omitempty"`
}

// EmbedJSON is an item embedded in a page.
type EmbedJSON struct {
	ID string `json:"id,omitempty"`
	// InShare is false for an item outside the share: the card then names nothing.
	InShare bool   `json:"inShare"`
	Name    string `json:"name,omitempty"`
	Type    string `json:"type,omitempty"`
	Mime    string `json:"mime,omitempty"`
	Size    int64  `json:"size,omitempty"`
}

// Block is one block of a page.
type Block struct {
	Type    string     `json:"type"`
	Depth   int        `json:"depth,omitempty"`
	Checked bool       `json:"checked,omitempty"`
	Runs    []Run      `json:"runs,omitempty"`
	Src     string     `json:"src,omitempty"`
	Alt     string     `json:"alt,omitempty"`
	Name    string     `json:"name,omitempty"`
	URL     string     `json:"url,omitempty"`
	Embed   *EmbedJSON `json:"embed,omitempty"`
}

// pageResolver supplies what the walk cannot know from the document alone.
type pageResolver struct {
	// Asset turns a stored asset hash into a URL, or "" when the page does not own it.
	Asset func(sha string) string
	// Item describes an item by id; ok is false for an id the share does not cover.
	Item func(id string) (EmbedJSON, bool)
}

var blockTypes = map[string]string{
	"HeadingOne": "heading1", "HeadingTwo": "heading2", "HeadingThree": "heading3", "Paragraph": "paragraph",
	"BulletedList": "bulleted", "NumberedList": "numbered", "TodoList": "todo", "Blockquote": "quote", "Code": "code", "Divider": "divider",
}

// BuildBlocks renders a stored page document. Invalid JSON gives no blocks.
func BuildBlocks(doc string, res pageResolver) []Block {
	var content map[string]any
	if doc == "" || json.Unmarshal([]byte(doc), &content) != nil {
		return []Block{}
	}
	type ordered struct {
		id    string
		order int
		data  map[string]any
	}
	var list []ordered
	for id, v := range content {
		if b, ok := v.(map[string]any); ok {
			order := 0
			if meta, ok := b["meta"].(map[string]any); ok {
				if o, ok := meta["order"].(float64); ok {
					order = int(o)
				}
			}
			list = append(list, ordered{id, order, b})
		}
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].order != list[j].order {
			return list[i].order < list[j].order
		}
		return list[i].id < list[j].id
	})
	out := make([]Block, 0, len(list))
	for _, o := range list {
		if b, ok := buildBlock(o.data, res); ok {
			out = append(out, b)
		}
	}
	return out
}

func buildBlock(data map[string]any, res pageResolver) (Block, bool) {
	kind, _ := data["type"].(string)
	value, _ := data["value"].([]any)
	depth := 0
	if meta, ok := data["meta"].(map[string]any); ok {
		if d, ok := meta["depth"].(float64); ok {
			depth = int(d)
		}
	}
	first := firstElement(value)
	props, _ := first["props"].(map[string]any)

	switch kind {
	case "Divider":
		return Block{Type: "divider"}, true
	case "Image":
		src, _ := props["src"].(string)
		alt, _ := props["alt"].(string)
		return Block{Type: "image", Src: resolveSrc(src, res), Alt: alt}, true
	case "Pdf":
		src, _ := props["src"].(string)
		name, _ := props["name"].(string)
		return Block{Type: "file", Src: resolveSrc(src, res), Name: name}, true
	case "Bookmark":
		url, _ := props["url"].(string)
		title, _ := props["title"].(string)
		if !safeHref(url) {
			return Block{}, false
		}
		return Block{Type: "bookmark", URL: url, Name: title}, true
	case "ItemEmbed":
		id, _ := props["itemId"].(string)
		if src, _ := props["src"].(string); id == "" && src != "" {
			// An inline file: a PDF block from before PDFs became embeds.
			name, _ := props["name"].(string)
			return Block{Type: "file", Src: resolveSrc(src, res), Name: name}, true
		}
		embed, ok := res.Item(id)
		if !ok {
			return Block{Type: "embed", Embed: &EmbedJSON{}}, true
		}
		return Block{Type: "embed", Embed: &embed}, true
	}

	runs := runsOf(value, res)
	t, known := blockTypes[kind]
	if !known {
		if len(runs) == 0 {
			return Block{}, false
		}
		t = "paragraph"
	}
	b := Block{Type: t, Depth: depth, Runs: runs}
	if t == "todo" {
		b.Checked, _ = props["checked"].(bool)
	}
	return b, true
}

func firstElement(value []any) map[string]any {
	if len(value) > 0 {
		if m, ok := value[0].(map[string]any); ok {
			return m
		}
	}
	return map[string]any{}
}

// resolveSrc maps an `asset:<sha>` reference to the link's asset URL and passes http(s) URLs through.
func resolveSrc(src string, res pageResolver) string {
	if sha, ok := strings.CutPrefix(src, "asset:"); ok {
		return res.Asset(sha)
	}
	if strings.HasPrefix(src, "https://") || strings.HasPrefix(src, "http://") {
		return src
	}
	return ""
}

// safeHref accepts the schemes a link may carry; `javascript:` and `data:` never reach the page.
func safeHref(href string) bool {
	h := strings.ToLower(strings.TrimSpace(href))
	return strings.HasPrefix(h, "https://") || strings.HasPrefix(h, "http://") || strings.HasPrefix(h, "mailto:")
}

// runsOf flattens the Slate elements of a block into runs, following nested link elements.
func runsOf(nodes []any, res pageResolver) []Run {
	var runs []Run
	var walk func(nodes []any, href, item string)
	walk = func(nodes []any, href, item string) {
		for _, n := range nodes {
			node, ok := n.(map[string]any)
			if !ok {
				continue
			}
			if text, ok := node["text"].(string); ok {
				r := Run{Text: text, Href: href, Item: item}
				r.Bold, _ = node["bold"].(bool)
				r.Italic, _ = node["italic"].(bool)
				r.Underline, _ = node["underline"].(bool)
				r.Strike, _ = node["strikethrough"].(bool)
				r.Code, _ = node["code"].(bool)
				runs = append(runs, r)
				continue
			}
			children, _ := node["children"].([]any)
			nodeProps, _ := node["props"].(map[string]any)
			h, it := href, item
			switch node["type"] {
			case "link":
				if u, _ := nodeProps["url"].(string); safeHref(u) {
					h = u
				}
			case "internal-link":
				if id, _ := nodeProps["linkedId"].(string); id != "" {
					if info, ok := res.Item(id); ok && info.InShare {
						it = id
					}
				}
			}
			walk(children, h, it)
		}
	}
	walk(nodes, "", "")
	return runs
}
