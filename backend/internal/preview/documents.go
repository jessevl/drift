// @file documents.go
// @description Searchable text for task lists and whiteboards, the counterpart of Derive for pages.
// Used by: internal/items (derived fields).
package preview

import (
	"encoding/json"
	"sort"
	"strings"
)

// WhiteboardText joins the text of every text element (and the label of shapes that carry one) in drawing order
// of their ids. The doc shape is {"elements": {"<id>": {"type": "text", "text": "..."}}, ...}.
func WhiteboardText(doc string) string {
	var parsed struct {
		Elements map[string]struct {
			Text      string `json:"text"`
			IsDeleted bool   `json:"isDeleted"`
		} `json:"elements"`
	}
	if err := json.Unmarshal([]byte(doc), &parsed); err != nil {
		return ""
	}
	ids := make([]string, 0, len(parsed.Elements))
	for id, el := range parsed.Elements {
		if !el.IsDeleted && strings.TrimSpace(el.Text) != "" {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	parts := make([]string, 0, len(ids))
	for _, id := range ids {
		parts = append(parts, strings.Join(strings.Fields(parsed.Elements[id].Text), " "))
	}
	return strings.Join(parts, " ")
}

// TasksText is the section names of a task list document. Individual tasks are rows of their own and are searched
// through tasks_fts; the list item only needs to be findable by its section names.
func TasksText(doc string) string {
	var parsed struct {
		Sections []struct {
			Name string `json:"name"`
		} `json:"sections"`
	}
	if err := json.Unmarshal([]byte(doc), &parsed); err != nil {
		return ""
	}
	names := make([]string, 0, len(parsed.Sections))
	for _, s := range parsed.Sections {
		if name := strings.TrimSpace(s.Name); name != "" {
			names = append(names, name)
		}
	}
	return strings.Join(names, " ")
}

// BaseText is the field names and view names of a base's document, so a base is findable by what it holds. Row text
// is searched through the base's own row search, never through the item.
func BaseText(doc string) string {
	var parsed struct {
		Fields map[string]struct {
			Name    string `json:"name"`
			Deleted bool   `json:"deleted"`
		} `json:"fields"`
		Views map[string]struct {
			Name string `json:"name"`
		} `json:"views"`
	}
	if err := json.Unmarshal([]byte(doc), &parsed); err != nil {
		return ""
	}
	var names []string
	for _, f := range parsed.Fields {
		if n := strings.TrimSpace(f.Name); n != "" && !f.Deleted {
			names = append(names, n)
		}
	}
	for _, v := range parsed.Views {
		if n := strings.TrimSpace(v.Name); n != "" {
			names = append(names, n)
		}
	}
	sort.Strings(names)
	return strings.Join(names, " ")
}

// Excerpt shortens text to at most max runes on a word boundary, for list previews.
func Excerpt(text string, max int) string {
	text = strings.Join(strings.Fields(text), " ")
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	cut := string(runes[:max])
	if i := strings.LastIndexByte(cut, ' '); i > max/2 {
		cut = cut[:i]
	}
	return strings.TrimSpace(cut)
}
