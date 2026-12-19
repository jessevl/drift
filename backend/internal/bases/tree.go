// @file tree.go
// @description Sub-rows of a base read in windows: every row keeps `treeKey`, the path of its ancestors' and its own (order, id) segments, so `ORDER BY treeKey` walks the whole tree depth-first on one index, a subtree is one key range, and a window can page, count and jump to any line of a tree. Also what a tree page tells the client: each row's depth among the rows the view shows and whether sub-rows follow it, and the collapsed rows whose subtrees a tree window leaves out.
// Used by: batch (the keys of created and moved rows), copy (the keys of a copied base), query (QueryRequest.Tree), migration 044i (its own copy of the key rules, for the backfill).
//
// A key is `<order>.<id>` per level, levels joined by `/`, top level first. Both separators sort below every character
// of an order key or an id ([0-9A-Za-z]), so siblings compare by (order, id) as the default order does, a row's key is
// a prefix of its descendants' keys, and the descendants of key K are exactly the keys in [K + "/", K + "0") ("0" is
// the byte after "/"). Siblings therefore follow their manual order: a view's sorts cannot reorder a tree that is read
// in windows (the device, which holds the whole base, sorts siblings by them).
//
// The keys are written in the transaction of the write that changes them: a created row gets its parent's key plus its
// segment, and a moved row (new parent or new order) gets a new key and moves its whole subtree in one range UPDATE.
// Trashed rows keep their keys, so a restore needs nothing. With a filter or a search, a row whose parent the view does
// not show hangs under its nearest shown ancestor (or at the top), where the device makes it a top-level row.
package bases

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MaxCollapsed is the most collapsed rows a tree window leaves out.
const MaxCollapsed = 200

// treeIndex is the index a tree window walks (migration 044i).
const treeIndex = "idx_base_rows_tree"

// TreePage is what a page of a tree window says about its rows, one entry per row: the depth among the rows the view
// shows, and whether shown sub-rows follow it (for a collapsed row: whether it has any to show).
type TreePage struct {
	Depth       []int  `json:"depth"`
	HasChildren []bool `json:"hasChildren"`
}

// treePlan is what a tree window adds to a query plan.
type treePlan struct {
	// where is the plan's condition before the collapsed subtrees are left out (depths and hidden sub-rows read it).
	where string
	// collapsed are the keys of the collapsed rows the request named that the view shows or hides.
	collapsed map[string]bool
}

func treeSeg(order, id string) string { return order + "." + id }

// subtreeRange is the key range of a key's descendants: [lo, hi).
func subtreeRange(key string) (lo, hi string) { return key + "/", key + "0" }

// treeAncestors returns the ids of a key's ancestors, top first.
func treeAncestors(key string) []string {
	segs := strings.Split(key, "/")
	out := make([]string, 0, len(segs)-1)
	for _, s := range segs[:len(segs)-1] {
		if i := strings.LastIndexByte(s, '.'); i >= 0 {
			out = append(out, s[i+1:])
		}
	}
	return out
}

// fixTreeKey sets a row's key from its parent's current key and moves its subtree along. Rows are fixed one by one in
// any order: each fix reads the stored keys, so a parent fixed later still carries the rows fixed under it before.
func fixTreeKey(db dbx.Builder, base, id string) error {
	var cur struct {
		Key    string `db:"treeKey"`
		Parent string `db:"parentRow"`
		Order  string `db:"order"`
	}
	if err := db.NewQuery("SELECT COALESCE(treeKey, '') AS treeKey, parentRow, `order` FROM base_rows WHERE base = {:b} AND id = {:id}").
		Bind(dbx.Params{"b": base, "id": id}).One(&cur); err != nil {
		return fmt.Errorf("read the tree key of row %s: %w", id, err)
	}
	key := treeSeg(cur.Order, id)
	if cur.Parent != "" && cur.Parent != id {
		var parent string
		err := db.NewQuery("SELECT COALESCE(treeKey, '') FROM base_rows WHERE base = {:b} AND id = {:id}").Bind(dbx.Params{"b": base, "id": cur.Parent}).Row(&parent)
		if err == nil && parent != "" {
			key = parent + "/" + key
		}
	}
	if key == cur.Key {
		return nil
	}
	if _, err := db.NewQuery("UPDATE base_rows SET treeKey = {:k} WHERE base = {:b} AND id = {:id}").Bind(dbx.Params{"k": key, "b": base, "id": id}).Execute(); err != nil {
		return fmt.Errorf("write the tree key of row %s: %w", id, err)
	}
	if cur.Key == "" {
		return nil
	}
	lo, hi := subtreeRange(cur.Key)
	if _, err := db.NewQuery("UPDATE base_rows SET treeKey = {:k} || substr(treeKey, {:n}) WHERE base = {:b} AND treeKey >= {:lo} AND treeKey < {:hi}").
		Bind(dbx.Params{"k": key, "n": len(cur.Key) + 1, "b": base, "lo": lo, "hi": hi}).Execute(); err != nil {
		return fmt.Errorf("move the subtree of row %s: %w", id, err)
	}
	return nil
}

// treeRow is the part of a row its key is made of.
type treeRow struct {
	ID     string `db:"id"`
	Parent string `db:"parentRow"`
	Order  string `db:"order"`
	Key    string `db:"treeKey"`
}

// treeKeysOf computes the key of every row. A row whose parent is not among them, or that sits in a cycle of parents,
// starts a tree of its own.
func treeKeysOf(rows []treeRow) map[string]string {
	byID := make(map[string]*treeRow, len(rows))
	for i := range rows {
		byID[rows[i].ID] = &rows[i]
	}
	keys := make(map[string]string, len(rows))
	onPath := map[string]bool{}
	var keyOf func(r *treeRow) string
	keyOf = func(r *treeRow) string {
		if k, ok := keys[r.ID]; ok {
			return k
		}
		k := treeSeg(r.Order, r.ID)
		if p := byID[r.Parent]; p != nil && r.Parent != r.ID && !onPath[p.ID] {
			onPath[r.ID] = true
			k = keyOf(p) + "/" + k
			delete(onPath, r.ID)
		}
		keys[r.ID] = k
		return k
	}
	for i := range rows {
		keyOf(&rows[i])
	}
	return keys
}

// rebuildTreeKeys writes the key of every row of a base (a copied base, whose parents were mapped after its rows).
func rebuildTreeKeys(db dbx.Builder, base string) error {
	var rows []treeRow
	if err := db.NewQuery("SELECT id, parentRow, `order`, COALESCE(treeKey, '') AS treeKey FROM base_rows WHERE base = {:b}").Bind(dbx.Params{"b": base}).All(&rows); err != nil {
		return fmt.Errorf("read the tree of %s: %w", base, err)
	}
	keys := treeKeysOf(rows)
	for _, r := range rows {
		if k := keys[r.ID]; k != r.Key {
			if _, err := db.NewQuery("UPDATE base_rows SET treeKey = {:k} WHERE id = {:id}").Bind(dbx.Params{"k": k, "id": r.ID}).Execute(); err != nil {
				return fmt.Errorf("write the tree key of row %s: %w", r.ID, err)
			}
		}
	}
	return nil
}

// hasSubRows says whether a base has a live row with a parent: only then is a tree request read as a tree.
func hasSubRows(app core.App, base string) (bool, error) {
	var n int
	err := app.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM base_rows WHERE base = {:b} AND parentRow != '' AND deleted = '' LIMIT 1)").Bind(dbx.Params{"b": base}).Row(&n)
	if err != nil {
		return false, fmt.Errorf("look for sub-rows of %s: %w", base, err)
	}
	return n > 0, nil
}

// treeQueryPlan is the plan of a tree window over `where`, or nil when the base has no sub-rows (the rows then come
// in the order of the sorts).
func (c *compiler) treeQueryPlan(app core.App, b *Base, where string, collapsed []string) (*queryPlan, error) {
	on, err := hasSubRows(app, b.ID)
	if err != nil || !on {
		return nil, err
	}
	tp := &treePlan{where: where}
	cut, keys, err := c.treeWhere(app, b.ID, collapsed)
	if err != nil {
		return nil, err
	}
	tp.collapsed = keys
	if cut != "" {
		where += " AND " + cut
	}
	// The key ends with the row id, so it alone is the order and the cursor.
	return &queryPlan{c: c, where: where, keys: []sortKey{{expr: "r.treeKey"}}, indexedBy: " INDEXED BY " + treeIndex, tree: tp}, nil
}

// treeWhere is the condition that leaves out the subtrees of the collapsed rows, and the keys of those rows. Collapsed
// rows inside another collapsed row's subtree are left out by that row's range already.
func (c *compiler) treeWhere(app core.App, base string, ids []string) (string, map[string]bool, error) {
	if len(ids) > MaxCollapsed {
		return "", nil, badRequest("collapse at most %d rows", MaxCollapsed)
	}
	valid := make([]string, 0, len(ids))
	for _, id := range ids {
		if itemIDPattern.MatchString(id) {
			valid = append(valid, id)
		}
	}
	keys := map[string]bool{}
	if len(valid) == 0 {
		return "", keys, nil
	}
	list, err := json.Marshal(valid)
	if err != nil {
		return "", nil, err
	}
	var found []string
	// A seek by id per collapsed row (see shownAncestorsFrom).
	if err := app.DB().NewQuery("SELECT r.treeKey FROM json_each({:ids}) AS a CROSS JOIN base_rows AS r WHERE r.id = a.value AND r.base = {:b} AND r.treeKey != ''").
		Bind(dbx.Params{"b": base, "ids": string(list)}).Column(&found); err != nil {
		return "", nil, fmt.Errorf("read the collapsed rows of %s: %w", base, err)
	}
	sort.Strings(found)
	var conds []string
	outer := ""
	for _, k := range found {
		keys[k] = true
		if outer != "" && strings.HasPrefix(k, outer+"/") {
			continue
		}
		outer = k
		lo, hi := subtreeRange(k)
		conds = append(conds, "NOT (r.treeKey >= "+c.bind(lo)+" AND r.treeKey < "+c.bind(hi)+")")
	}
	return strings.Join(conds, " AND "), keys, nil
}

// treePage reads the depth of each row of a tree page and whether sub-rows follow it. `keys` are the rows' keys and
// `next` the key of the row after the page (” at the end).
func (p *queryPlan) treePage(app core.App, keys []string, next string) (*TreePage, error) {
	out := &TreePage{Depth: make([]int, len(keys)), HasChildren: make([]bool, len(keys))}
	if len(keys) == 0 {
		return out, nil
	}
	seen := map[string]bool{}
	var ancestors []string
	for _, k := range keys {
		for _, id := range treeAncestors(k) {
			if !seen[id] {
				seen[id] = true
				ancestors = append(ancestors, id)
			}
		}
	}
	shown := map[string]bool{}
	if len(ancestors) > 0 {
		list, err := json.Marshal(ancestors)
		if err != nil {
			return nil, err
		}
		params := p.paramsCopy()
		params["ta"] = string(list)
		var ids []string
		if err := app.DB().NewQuery(shownAncestorsFrom + p.tree.where).Bind(params).Column(&ids); err != nil {
			return nil, fmt.Errorf("read the shown ancestors: %w", err)
		}
		for _, id := range ids {
			shown[id] = true
		}
	}
	for i, k := range keys {
		for _, id := range treeAncestors(k) {
			if shown[id] {
				out.Depth[i]++
			}
		}
		after := next
		if i+1 < len(keys) {
			after = keys[i+1]
		}
		lo, hi := subtreeRange(k)
		if !p.tree.collapsed[k] {
			// Depth-first, the first shown descendant of a row comes right after it.
			out.HasChildren[i] = after != "" && strings.HasPrefix(after, lo)
			continue
		}
		params := p.paramsCopy()
		params["tlo"], params["thi"] = lo, hi
		var n int
		if err := app.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM base_rows AS r INDEXED BY " + treeIndex + " WHERE " + p.tree.where + " AND r.treeKey >= {:tlo} AND r.treeKey < {:thi} LIMIT 1)").Bind(params).Row(&n); err != nil {
			return nil, fmt.Errorf("look for hidden sub-rows: %w", err)
		}
		out.HasChildren[i] = n > 0
	}
	return out, nil
}

// shownAncestorsSQL is the statement that keeps, of the ancestor ids in the JSON array {:ta}, those the view shows.
// The CROSS JOIN makes it a seek by id per ancestor: the planner would rather walk the whole base by its index (the
// where clause names the base).
const shownAncestorsFrom = "SELECT r.id FROM json_each({:ta}) AS a CROSS JOIN base_rows AS r WHERE r.id = a.value AND "

// paramsCopy is a copy of the plan's bound parameters, for a statement that adds its own.
func (p *queryPlan) paramsCopy() dbx.Params {
	out := make(dbx.Params, len(p.c.params)+4)
	for k, v := range p.c.params {
		out[k] = v
	}
	return out
}
