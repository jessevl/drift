// @file sentence.go
// @description The rule sentence of a smart folder ("Files and photos · modified this week · in House"): the item's excerpt, so it feeds search and the Drive row subtitle.
// Used by: the item hooks (excerpt). Mirrored by frontend/src/features/smart/sentence.ts; both are tested against shared/smart-sentences.json.
package smart

import (
	"fmt"
	"strconv"
	"strings"
)

// Names resolves ids to display names for the sentence. A nil function, or an empty answer, means "missing".
type Names struct {
	Folder func(id string) string
	User   func(id string) string
}

var showLabels = map[string]string{"file": "files", "page": "pages", "board": "boards", "photo": "photos", "folder": "folders", "row": "records"}

// Sentence describes a document in one line.
func Sentence(d Doc, n Names) string {
	parts := []string{showPhrase(d.Show)}
	if p := groupPhrase(d.Root, n, true); p != "" {
		parts = append(parts, p)
	}
	if d.Scope.Kind == "folder" {
		name := folderName(n, d.Scope.Folder)
		if d.Scope.Subtree {
			parts = append(parts, "in "+name)
		} else {
			parts = append(parts, "directly in "+name)
		}
	}
	return strings.Join(parts, " · ")
}

func showPhrase(show []string) string {
	if len(show) == 0 {
		return "Everything"
	}
	words := make([]string, len(show))
	for i, k := range show {
		words[i] = showLabels[k]
	}
	var s string
	if len(words) == 1 {
		s = words[0]
	} else {
		s = strings.Join(words[:len(words)-1], ", ") + " and " + words[len(words)-1]
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func groupPhrase(g Group, n Names, top bool) string {
	var phrases []string
	for _, node := range g.Rules {
		switch {
		case node.Group != nil:
			if p := groupPhrase(*node.Group, n, false); p != "" {
				phrases = append(phrases, p)
			}
		case node.Rule != nil:
			if p := RulePhrase(*node.Rule, n); p != "" {
				phrases = append(phrases, p)
			}
		}
	}
	if len(phrases) == 0 {
		return ""
	}
	if g.Op == "any" {
		if len(phrases) == 1 {
			return phrases[0]
		}
		joined := strings.Join(phrases, " or ")
		if top {
			return "any of: " + joined
		}
		return "(" + joined + ")"
	}
	if top {
		return strings.Join(phrases, " · ")
	}
	return "(" + strings.Join(phrases, " and ") + ")"
}

func folderName(n Names, id string) string {
	if id == RootFolder {
		return "Drive"
	}
	if n.Folder != nil {
		if name := n.Folder(id); name != "" {
			return name
		}
	}
	return "a missing folder"
}

func personName(n Names, id string) string {
	if id == MeToken {
		return "you"
	}
	if n.User != nil {
		if name := n.User(id); name != "" {
			return name
		}
	}
	return "someone"
}

func people(n Names, ids []string) string {
	names := make([]string, len(ids))
	for i, id := range ids {
		names[i] = personName(n, id)
	}
	return strings.Join(names, " or ")
}

func plural(count int, unit string) string {
	word := strings.TrimSuffix(unit, "s")
	if count == 1 {
		return "1 " + word
	}
	return strconv.Itoa(count) + " " + word + "s"
}

// RulePhrase describes one rule ("modified this week").
func RulePhrase(r Rule, n Names) string {
	_, _, v, err := r.Resolve()
	if err != nil {
		return ""
	}
	switch r.Field {
	case "kind":
		if r.Op == "is_not" {
			return "kind is not " + strings.Join(v.Strings, " or ")
		}
		return "kind is " + strings.Join(v.Strings, " or ")
	case "name":
		return map[string]string{"contains": "name contains", "starts_with": "name starts with", "is": "name is"}[r.Op] + ` "` + v.Text + `"`
	case "text":
		return `text contains "` + v.Text + `"`
	case "tag":
		switch r.Op {
		case "has_all":
			return "tagged " + strings.Join(v.Strings, " and ")
		case "has_none":
			return "not tagged " + strings.Join(v.Strings, " or ")
		case "has_no_tags":
			return "untagged"
		}
		return "tagged " + strings.Join(v.Strings, " or ")
	case "person":
		switch r.Op {
		case "in_photo":
			return "with " + v.Text
		case "not_in_photo":
			return "without " + v.Text
		}
		return map[string]string{"created_by": "created by", "not_created_by": "not created by", "modified_by": "changed by", "not_modified_by": "not changed by"}[r.Op] + " " + people(n, v.Strings)
	case "modified":
		return datePhrase("modified", r.Op, v)
	case "created":
		return datePhrase("created", r.Op, v)
	case "taken":
		return datePhrase("taken", r.Op, v)
	case "opened":
		switch r.Op {
		case "never":
			return "never opened"
		case "older_than":
			return "not opened in " + plural(v.Number, v.Unit)
		}
		return "opened in the last " + plural(v.Number, v.Unit)
	case "starred":
		if v.Bool == (r.Op == "is") {
			return "starred"
		}
		return "not starred"
	case "location":
		name := folderName(n, v.Folder)
		prefix := "in "
		switch {
		case r.Op == "not_in" && v.Subtree:
			prefix = "not in "
		case r.Op == "not_in":
			prefix = "not directly in "
		case !v.Subtree:
			prefix = "directly in "
		}
		return prefix + name
	case "screenshot":
		if v.Bool == (r.Op == "is") {
			return "screenshots"
		}
		return "not screenshots"
	case "place":
		if r.Op == "any" {
			return "with a location"
		}
		where := v.Label
		if where == "" {
			where = fmt.Sprintf("%.2f, %.2f", v.Lat, v.Lon)
		}
		return fmt.Sprintf("near %s (%s km)", where, strconv.FormatFloat(v.RadiusKm, 'f', -1, 64))
	case "base":
		names := make([]string, len(v.Strings))
		for i, id := range v.Strings {
			names[i] = folderName(n, id)
		}
		if r.Op == "is_not" {
			return "not in " + strings.Join(names, " or ")
		}
		return "in " + strings.Join(names, " or ")
	case "cell_person":
		switch r.Op {
		case "is_not":
			return r.Column + " is not " + people(n, v.Strings)
		case "is_empty":
			return r.Column + " is empty"
		}
		return r.Column + " is " + people(n, v.Strings)
	case "cell_date":
		switch r.Op {
		case "is_overdue":
			return r.Column + " is past"
		case "is_empty":
			return r.Column + " is empty"
		}
		return datePhrase(r.Column, r.Op, v)
	case "cell_option":
		switch r.Op {
		case "is_not":
			return r.Column + ` is not "` + v.Text + `"`
		case "is_empty":
			return r.Column + " is empty"
		}
		return r.Column + ` is "` + v.Text + `"`
	case "cell_checkbox":
		if r.Op == "is_unchecked" {
			return r.Column + " is not checked"
		}
		return r.Column + " is checked"
	case "cell_text":
		if r.Op == "is_empty" {
			return r.Column + " is empty"
		}
		return r.Column + ` contains "` + v.Text + `"`
	case "size":
		switch r.Op {
		case "less_than":
			return "smaller than " + FormatBytes(v.Bytes)
		case "between":
			return "between " + FormatBytes(v.Min) + " and " + FormatBytes(v.Max)
		}
		return "bigger than " + FormatBytes(v.Bytes)
	}
	return ""
}

func datePhrase(noun, op string, v Value) string {
	switch op {
	case "is_today":
		return noun + " today"
	case "is_this_week":
		return noun + " this week"
	case "is_this_month":
		return noun + " this month"
	case "in_next":
		return noun + " in the next " + plural(v.Number, v.Unit)
	case "in_last":
		return noun + " in the last " + plural(v.Number, v.Unit)
	case "older_than":
		return noun + " more than " + plural(v.Number, v.Unit) + " ago"
	case "before":
		return noun + " before " + v.Date
	case "after":
		return noun + " after " + v.Date
	case "on":
		return noun + " on " + v.Date
	case "between":
		return noun + " between " + v.From + " and " + v.To
	}
	return ""
}

// FormatBytes writes a size the way the app's listings do: 1024-based, one decimal below 10.
func FormatBytes(b int64) string {
	units := []string{"B", "KB", "MB", "GB", "TB"}
	if b <= 0 {
		return "0 B"
	}
	value, exp := float64(b), 0
	for value >= 1024 && exp < len(units)-1 {
		value /= 1024
		exp++
	}
	if exp == 0 || value >= 10 {
		return fmt.Sprintf("%d %s", int64(value+0.5), units[exp])
	}
	return fmt.Sprintf("%.1f %s", value, units[exp])
}
