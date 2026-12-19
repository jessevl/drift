// @file links.go
// @description The links index: finds the items a native document links to or embeds, and keeps `item_links` equal to them.
// Used by: the item create and update hooks and copy.
//
// A page links to an item with an `internal-link` block (props.linkedId), mentions a task with the same block
// (props.taskId) and embeds an item with an `item-embed` block (props.itemId). An inline text link whose url is `/i/<id>` links too. A task is not an item, so its id sits in
// `item_links.target` like any other: backlinks of a task are read with the same query. The walk looks at every object of the document that has a `type` and `props`, so the same code serves
// page blocks, task list documents and whiteboards, wherever they put such an element.
package items

import (
	"encoding/json"
	"regexp"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

var linkTargetPattern = regexp.MustCompile(`^[a-z0-9]{15}$`)

// inlineLinkPattern matches the url of an inline text link to an item (`@` or `[[` in the middle of a sentence): `/i/<id>`.
var inlineLinkPattern = regexp.MustCompile(`^/i/([a-z0-9]{15})$`)

// linkProps maps an element type to the props that hold the id it points at.
var linkProps = map[string][]string{"internal-link": {"linkedId", "taskId"}, "item-embed": {"itemId"}}

// LinkTargets returns the distinct ids a document links or embeds, sorted. Invalid JSON yields none.
func LinkTargets(doc string) []string {
	if !strings.Contains(doc, "internal-link") && !strings.Contains(doc, "item-embed") && !strings.Contains(doc, `"/i/`) {
		return nil
	}
	var root any
	if err := json.Unmarshal([]byte(doc), &root); err != nil {
		return nil
	}
	seen := map[string]bool{}
	var walk func(v any)
	walk = func(v any) {
		switch n := v.(type) {
		case map[string]any:
			if typ, ok := n["type"].(string); ok {
				if typ == "link" {
					if props, ok := n["props"].(map[string]any); ok {
						if url, ok := props["url"].(string); ok {
							if m := inlineLinkPattern.FindStringSubmatch(url); m != nil {
								seen[m[1]] = true
							}
						}
					}
				}
				if names, ok := linkProps[typ]; ok {
					if props, ok := n["props"].(map[string]any); ok {
						for _, prop := range names {
							if id, ok := props[prop].(string); ok && linkTargetPattern.MatchString(id) {
								seen[id] = true
							}
						}
					}
				}
			}
			for _, child := range n {
				walk(child)
			}
		case []any:
			for _, child := range n {
				walk(child)
			}
		}
	}
	walk(root)
	if len(seen) == 0 {
		return nil
	}
	out := make([]string, 0, len(seen))
	for id := range seen {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// rebuildLinks makes the source's item_links rows match its document. Run it inside the transaction of the save.
func rebuildLinks(tx core.App, source, workspace, doc string) error {
	want := LinkTargets(doc)
	if extra := baseLinkTargets(tx, source); len(extra) > 0 { // the page and item cells of a base's rows
		want = mergeTargets(want, extra)
	}
	return syncLinks(tx, source, workspace, want)
}

// syncLinks makes the source's item_links rows equal want.
func syncLinks(tx core.App, source, workspace string, want []string) error {
	var have []string
	if err := tx.DB().NewQuery(`SELECT target FROM item_links WHERE source = {:source}`).Bind(dbx.Params{"source": source}).Column(&have); err != nil {
		return err
	}
	wantSet := make(map[string]bool, len(want))
	for _, t := range want {
		wantSet[t] = true
	}
	haveSet := make(map[string]bool, len(have))
	for _, t := range have {
		haveSet[t] = true
		if wantSet[t] {
			continue
		}
		if _, err := tx.DB().NewQuery(`DELETE FROM item_links WHERE source = {:source} AND target = {:target}`).Bind(dbx.Params{"source": source, "target": t}).Execute(); err != nil {
			return err
		}
	}
	for _, t := range want {
		if haveSet[t] {
			continue
		}
		if _, err := tx.DB().NewQuery(`INSERT INTO item_links (id, workspace, source, target) VALUES ({:id}, {:workspace}, {:source}, {:target})`).
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "workspace": workspace, "source": source, "target": t}).Execute(); err != nil {
			return err
		}
	}
	return nil
}
