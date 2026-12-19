// @file legacy.go
// @description Reads a stored smart-folder document that still has task rules: the rules on task fields, the task kind in `show` and the due-date sort and grouping are dropped, so the folder opens as an item-level one.
// Used by: ParseString (stored documents: the item hooks and the engine's id lookups).
//
// Smart folders find items, including task list files; tasks are found by the views of Tasks. A document written
// before that decision is never rejected for it, and nothing is migrated: the rules are dropped each time it is read.
package smart

import "encoding/json"

// legacyFields are the rule fields that only existed for tasks.
var legacyFields = map[string]bool{"assignee": true, "status": true, "due": true}

// Dropped says what reading a stored document left out; the zero value means nothing.
type Dropped struct {
	// Any is true when a task rule, the task kind or a due-date display was dropped.
	Any bool
	// Empty is true when the folder showed only tasks: it now shows nothing.
	Empty bool
}

// ParseStored reads a stored document leniently: task-level parts are dropped instead of rejected.
func ParseStored(raw []byte) (Doc, Dropped, error) {
	var out Dropped
	rows := false // a records folder keeps its due sort and grouping: those name a date column of its bases
	var tree map[string]json.RawMessage
	if err := json.Unmarshal(raw, &tree); err != nil {
		d, err := Parse(raw)
		return d, out, err
	}
	if show, ok := tree["show"]; ok {
		var kinds []string
		if json.Unmarshal(show, &kinds) == nil {
			kept := make([]string, 0, len(kinds))
			for _, k := range kinds {
				if k != "task" {
					kept = append(kept, k)
				}
			}
			rows = len(kept) == 1 && kept[0] == RowKind
			if len(kept) != len(kinds) {
				out.Any, out.Empty = true, len(kept) == 0
				tree["show"], _ = json.Marshal(kept)
			}
		}
	}
	if rootRaw, ok := tree["root"]; ok {
		var root map[string]any
		if json.Unmarshal(rootRaw, &root) == nil && stripLegacy(root) {
			out.Any = true
			tree["root"], _ = json.Marshal(root)
		}
	}
	if dispRaw, ok := tree["display"]; ok {
		var disp map[string]any
		if json.Unmarshal(dispRaw, &disp) == nil {
			changed := false
			if disp["sortBy"] == "due" && !rows {
				disp["sortBy"], changed = "modified", true
			}
			if disp["groupBy"] == "due" && !rows {
				disp["groupBy"], changed = "none", true
			}
			if changed {
				out.Any = true
				tree["display"], _ = json.Marshal(disp)
			}
		}
	}
	if !out.Any {
		d, err := Parse(raw)
		return d, out, err
	}
	fixed, _ := json.Marshal(tree)
	d, err := Parse(fixed)
	d.NoItems = out.Empty
	return d, out, err
}

// stripLegacy removes the rules on task fields from a decoded group, at any depth, and reports whether it did.
func stripLegacy(group map[string]any) bool {
	rules, _ := group["rules"].([]any)
	kept := make([]any, 0, len(rules))
	changed := false
	for _, n := range rules {
		node, ok := n.(map[string]any)
		if !ok {
			kept = append(kept, n)
			continue
		}
		if _, nested := node["rules"]; nested {
			if stripLegacy(node) {
				changed = true
			}
		} else if f, _ := node["field"].(string); legacyFields[f] {
			changed = true
			continue
		}
		kept = append(kept, n)
	}
	if changed {
		group["rules"] = kept
	}
	return changed
}
