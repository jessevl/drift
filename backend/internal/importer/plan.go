// @file plan.go
// @description Plans an import without writing anything: the page tree, the ids every record will have, the converted documents and the set of files to store. Writing the plan is exec.go's job.
//
// Planning is the same for real and dry runs, so the report of a dry run says what the real run will do.
// Used by: run.go.
package importer

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// inboxPlaceholder stands for the id of Tasks/Inbox.dtasks, which only exists once the workspace does.
const inboxPlaceholder = "@inbox"

type nodeKind int

const (
	kindPage nodeKind = iota
	kindTasks
)

// node is one Planneer page on its way to becoming a Drift item.
type node struct {
	p        *srcPage
	kind     nodeKind
	parent   *node
	children []*node

	id        string // the item id (the Planneer id unless it had to change)
	folderID  string // the page folder's id when the page has subpages
	page      *pageResult
	doc       json.RawMessage // a task list's document
	cover     json.RawMessage
	tags      []string
	synthetic bool // a note created from the description of a task board
}

// hasSubpages reports whether the page becomes a page folder: only pages live inside one.
func (n *node) hasSubpages() bool {
	if n.kind != kindPage {
		return false
	}
	for _, c := range n.children {
		if c.kind == kindPage {
			return true
		}
	}
	return false
}

// taskPlan is a task row to create.
type taskPlan struct {
	t           *srcTask
	id          string
	list        string // item id of the list, or inboxPlaceholder
	linkedItems json.RawMessage
}

// plan is everything an import will write.
type plan struct {
	roots  []*node
	nodes  map[string]*node // by Planneer id
	tasks  []*taskPlan
	assets *assetSet
}

var dailyDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func lessNodes(a, b *srcPage) bool {
	if a.Order != b.Order {
		return a.Order < b.Order
	}
	if a.Created != b.Created {
		return a.Created < b.Created
	}
	return a.ID < b.ID
}

// buildPlan reads the workspace into a plan.
func buildPlan(app core.App, src *source, ws srcWorkspace, rep *Report) (*plan, error) {
	pages := src.pagesByWS[ws.ID]
	tasks := src.tasksByWS[ws.ID]
	pl := &plan{nodes: map[string]*node{}, assets: newAssetSet()}

	for _, p := range pages {
		kind := kindPage
		switch {
		case p.ViewMode == "tasks":
			kind = kindTasks
			rep.TaskBoards++
		case p.IsDailyNote:
			rep.DailyNotes++
		case p.ViewMode == "collection":
			rep.Collections++
		default:
			rep.Notes++
		}
		if p.SourceOrigin != "" {
			rep.convert("BOOX source fields dropped from a page")
		}
		if p.IsReadOnly {
			rep.convert("read-only flag dropped from a page")
		}
		pl.nodes[p.ID] = &node{p: p, kind: kind}
	}

	// Tree: a parent that does not exist makes the page a root.
	for _, p := range pages {
		n := pl.nodes[p.ID]
		if p.Parent != "" {
			if par, ok := pl.nodes[p.Parent]; ok && p.Parent != p.ID {
				n.parent = par
				continue
			}
			rep.convert("page whose parent does not exist -> top-level page")
		}
	}
	// A cycle (a page that is its own ancestor) never reaches a root. Walking in id order cuts it at its lowest id.
	for _, p := range pages {
		n := pl.nodes[p.ID]
		for hops, a := 0, n.parent; a != nil && hops <= len(pages); hops, a = hops+1, a.parent {
			if a == n {
				n.parent = nil
				rep.failed(fmt.Sprintf("page %q (%s)", n.p.Title, n.p.ID), "it was part of a parent cycle; the cycle was cut here and the page became top-level")
				break
			}
		}
	}
	ordered := make([]*node, 0, len(pages))
	for _, p := range pages {
		ordered = append(ordered, pl.nodes[p.ID])
	}
	sort.Slice(ordered, func(i, j int) bool { return lessNodes(ordered[i].p, ordered[j].p) })
	for _, n := range ordered {
		if n.parent == nil {
			pl.roots = append(pl.roots, n)
		} else {
			n.parent.children = append(n.parent.children, n)
		}
	}

	// A task board with a written description keeps it as a note next to the board.
	for _, n := range ordered {
		if n.kind == kindTasks && contentHasText(n.p.Content) {
			note := &srcPage{
				ID: "note:" + n.p.ID, Workspace: n.p.Workspace, Title: n.p.Title + " notes", Content: n.p.Content,
				Images: n.p.Images, Files: n.p.Files, ViewMode: "note", Order: n.p.Order, Created: n.p.Created, Updated: n.p.Updated,
			}
			nn := &node{p: note, kind: kindPage, parent: n.parent, synthetic: true}
			siblings := &pl.roots
			if n.parent != nil {
				siblings = &n.parent.children
			}
			at := 0
			for i, s := range *siblings {
				if s == n {
					at = i + 1
				}
			}
			*siblings = append((*siblings)[:at], append([]*node{nn}, (*siblings)[at:]...)...)
			rep.convert("task board description -> a note next to the board")
		}
	}

	// Ids, in tree order.
	pageSpace := newIDSpace(app, "items")
	var assign func(n *node) error
	assign = func(n *node) error {
		if n.synthetic {
			id, err := pageSpace.derive("note:" + n.p.ID)
			if err != nil {
				return err
			}
			n.id = id
		} else {
			id, changed, err := pageSpace.keep(n.p.ID)
			if err != nil {
				return err
			}
			n.id = id
			if changed {
				rep.IDChanges = append(rep.IDChanges, fmt.Sprintf("page %q: %s -> %s", n.p.Title, n.p.ID, id))
			}
		}
		for _, c := range n.children {
			if err := assign(c); err != nil {
				return err
			}
		}
		return nil
	}
	for _, r := range pl.roots {
		if err := assign(r); err != nil {
			return nil, err
		}
	}
	pageIDs := map[string]string{}
	var each func(n *node)
	each = func(n *node) {
		if !n.synthetic {
			pageIDs[n.p.ID] = n.id
		}
		for _, c := range n.children {
			each(c)
		}
	}
	for _, r := range pl.roots {
		each(r)
	}

	// Tasks: ids and lists.
	taskSpace := newIDSpace(app, "tasks")
	taskIDs := map[string]string{}
	taskList := map[string]string{}
	for _, t := range tasks {
		id, changed, err := taskSpace.keep(t.ID)
		if err != nil {
			return nil, err
		}
		if changed {
			rep.IDChanges = append(rep.IDChanges, fmt.Sprintf("task %q: %s -> %s", t.Title, t.ID, id))
		}
		taskIDs[t.ID] = id
		list := inboxPlaceholder
		switch par := pl.nodes[t.ParentPage]; {
		case t.ParentPage == "":
			rep.Inboxed = append(rep.Inboxed, fmt.Sprintf("%q: it had no list", t.Title))
		case par == nil:
			rep.Inboxed = append(rep.Inboxed, fmt.Sprintf("%q: its list %s does not exist", t.Title, t.ParentPage))
		case par.kind != kindTasks:
			rep.Inboxed = append(rep.Inboxed, fmt.Sprintf("%q: it belonged to the page %q, which is not a task board", t.Title, par.p.Title))
		default:
			list = par.id
		}
		taskList[t.ID] = list
		pl.tasks = append(pl.tasks, &taskPlan{t: t, id: id, list: list})
	}
	rep.Tasks = len(tasks)

	// Documents.
	boardSpace := func(seed string) (string, error) { return pageSpace.derive(seed) }
	cc := &convCtx{rep: rep, src: src, assets: pl.assets, pageIDs: pageIDs, taskList: taskList, boardIDs: boardSpace, names: map[string]string{}}
	var convert func(n *node) error
	convert = func(n *node) error {
		if err := pl.convertNode(cc, src, n, rep); err != nil {
			return err
		}
		for _, c := range n.children {
			if err := convert(c); err != nil {
				return err
			}
		}
		return nil
	}
	for _, r := range pl.roots {
		if err := convert(r); err != nil {
			return nil, err
		}
	}
	for _, r := range pl.roots {
		pl.assignFolderIDs(r, pageSpace)
	}
	for _, t := range pl.tasks {
		t.linkedItems = linkedItemsOf(t.t, pageIDs, taskIDs, rep)
		if t.t.Assignee != "" {
			rep.convert("task assignee dropped (Planneer users are not Drift users)")
		}
		if t.t.RecurringParent != "" {
			rep.convert("task recurringParentId dropped (Drift derives the series)")
		}
	}
	return pl, nil
}

// assignFolderIDs gives every page with subpages the id of its folder.
func (pl *plan) assignFolderIDs(n *node, space *idSpace) {
	if n.hasSubpages() {
		id, err := space.derive("folder:" + n.id)
		if err == nil {
			n.folderID = id
		}
	}
	for _, c := range n.children {
		pl.assignFolderIDs(c, space)
	}
}

// convertNode converts the body, cover and tags of one node.
func (pl *plan) convertNode(cc *convCtx, src *source, n *node, rep *Report) error {
	p := n.p
	switch n.kind {
	case kindPage:
		res, err := cc.convertPage(p)
		if err != nil {
			return err
		}
		n.page = res
	case kindTasks:
		doc, err := tasksDoc(p, rep)
		if err != nil {
			return err
		}
		n.doc = doc
		n.page = &pageResult{UsedRefs: map[string]bool{}}
	}
	if !n.synthetic {
		pl.account(cc, src, n, rep)
	}
	n.tags = tagsOf(p.Tags)
	return nil
}

// account counts a page's attachments and reports those no block uses.
func (pl *plan) account(cc *convCtx, src *source, n *node, rep *Report) {
	p := n.p
	rep.ImageFiles += len(p.Images)
	rep.AttachmentFiles += len(p.Files)
	for _, ref := range attachmentRefs(p) {
		if !n.page.UsedRefs[ref] {
			rep.Unreferenced = append(rep.Unreferenced, fmt.Sprintf("page %q: %s", p.Title, strings.TrimPrefix(ref, p.ID+"/")))
		}
	}
	switch {
	case p.CoverImage != "":
		path := src.filePath(p.ID, p.CoverImage)
		var a *asset
		var err error
		if path != "" {
			a, err = pl.assets.addFile(path)
		}
		if path == "" || err != nil {
			rep.failed(fmt.Sprintf("page %q (%s)", p.Title, p.ID), "its cover image could not be read; no cover was set")
			break
		}
		rep.Covers++
		cover := map[string]any{"kind": "image", "src": "asset:" + a.SHA}
		if p.CoverAttribution != "" {
			cover["attribution"] = p.CoverAttribution
		}
		n.cover, _ = json.Marshal(cover)
	case p.CoverGradient != "":
		id := gradientFor(p.CoverGradient)
		n.cover, _ = json.Marshal(map[string]any{"kind": "gradient", "value": id})
		rep.convert("cover gradient -> one of Drift's named gradients")
	}
}

// coverGradients are the ids of the gradients Drift offers (frontend/src/items/cover.ts).
var coverGradients = []string{"dawn", "coral", "sand", "mist", "dusk", "ink"}

// gradientFor picks one of Drift's gradients for a Planneer CSS gradient, the same one every time.
func gradientFor(css string) string {
	sum := 0
	for _, b := range []byte(css) {
		sum = (sum*31 + int(b)) % 9973
	}
	return coverGradients[sum%len(coverGradients)]
}

// tagsOf reads Planneer's tags, a JSON array or a comma-separated string.
func tagsOf(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return nil
	}
	var tags []string
	if strings.HasPrefix(raw, "[") {
		if json.Unmarshal([]byte(raw), &tags) != nil {
			return nil
		}
	} else {
		tags = strings.Split(raw, ",")
	}
	var out []string
	seen := map[string]bool{}
	for _, t := range tags {
		t = strings.TrimSpace(t)
		if t != "" && !seen[strings.ToLower(t)] {
			seen[strings.ToLower(t)] = true
			out = append(out, t)
		}
	}
	return out
}

// contentHasText reports whether a stored page body holds any visible text.
func contentHasText(content string) bool {
	content = strings.TrimSpace(content)
	if content == "" || content == "null" {
		return false
	}
	var blocks map[string]any
	if json.Unmarshal([]byte(content), &blocks) != nil {
		return false
	}
	return hasText(blocks)
}

// linkedItemsOf rewrites the links a task keeps to pages and other tasks.
func linkedItemsOf(t *srcTask, pageIDs, taskIDs map[string]string, rep *Report) json.RawMessage {
	if len(t.LinkedItems) == 0 {
		return nil
	}
	var items []map[string]any
	if json.Unmarshal(t.LinkedItems, &items) != nil {
		rep.failed(fmt.Sprintf("task %q (%s)", t.Title, t.ID), "its linked items could not be read and were dropped")
		return nil
	}
	for _, it := range items {
		id, _ := it["id"].(string)
		kind, _ := it["type"].(string)
		ids := pageIDs
		if kind == "task" {
			ids = taskIDs
		}
		if target, ok := ids[id]; ok {
			if target != id {
				it["id"] = target
				rep.convert("task link rewritten to a changed id")
			}
		} else {
			rep.Unresolved = append(rep.Unresolved, fmt.Sprintf("task %q (%s): linked %s %s does not exist", t.Title, t.ID, kind, id))
		}
	}
	out, err := json.Marshal(items)
	if err != nil {
		return nil
	}
	return out
}

// itemName turns a title into a name that passes the name rules, and says whether it had to change.
func itemName(title, ext string) (string, bool) {
	name := strings.Map(func(r rune) rune {
		switch {
		case r == '/' || r == '\\':
			return '-'
		case r < 0x20 || r == 0x7f:
			return -1
		}
		return r
	}, title)
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." {
		name = "Untitled"
	}
	limit := 255 - len(ext) - 8 // room for the extension and a " (99)" suffix
	for len(name) > limit {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	name = strings.TrimSpace(name)
	return name, name != title
}
