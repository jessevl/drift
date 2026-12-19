// @file exportnames.go
// @description Names for the ids an export of display values would otherwise write: members (and created-by, last-edited-by) by their name in the workspace, related rows by their primary value, pages and items by their name. Raw-value exports keep the ids.
// Used by: export.go (ExportRows).
//
// The ids of each page of rows are looked up together (one bound IN query per kind) and cached for the rest of the
// export. Only what belongs to the base's workspace is named: a member of another workspace, a row of a base elsewhere
// or an item that is gone keeps its id, so an export never reveals more than the grid does.
package bases

import (
	"encoding/json"
	"fmt"
	"path"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

type nameKind int

const (
	kindNone nameKind = iota
	kindMember
	kindRow
	kindItem
)

func nameKindOf(f FieldDef) nameKind {
	switch f.Type {
	case TypeMember, TypeCreatedBy, TypeLastEditedBy:
		return kindMember
	case TypeRelation:
		return kindRow
	case TypePage, TypeItem:
		return kindItem
	}
	return kindNone
}

// exportNames resolves and caches the names of one export.
type exportNames struct {
	app     core.App
	base    *Base
	members map[string]string
	items   map[string]string
	// rows by target base, and the target bases (nil when the base cannot be read).
	rows    map[string]map[string]string
	targets map[string]*Base
}

func newExportNames(app core.App, b *Base) *exportNames {
	return &exportNames{app: app, base: b, members: map[string]string{}, items: map[string]string{}, rows: map[string]map[string]string{}, targets: map[string]*Base{}}
}

// idsOf reads a cell as its ids: one id or a list.
func idsOf(v json.RawMessage) ([]string, bool) {
	var one string
	if json.Unmarshal(v, &one) == nil {
		return []string{one}, false
	}
	var many []string
	if json.Unmarshal(v, &many) == nil {
		return many, true
	}
	return nil, false
}

// load looks up the names of the ids a page of rows holds in the given fields.
func (n *exportNames) load(fields []FieldDef, rows []Row) error {
	members, items := map[string]bool{}, map[string]bool{}
	byTarget := map[string]map[string]bool{}
	for _, f := range fields {
		kind := nameKindOf(f)
		if kind == kindNone {
			continue
		}
		target := f.calc().Target
		for _, r := range rows {
			ids, _ := idsOf(rowValue(f, r))
			for _, id := range ids {
				switch kind {
				case kindMember:
					if _, ok := n.members[id]; !ok {
						members[id] = true
					}
				case kindItem:
					if _, ok := n.items[id]; !ok {
						items[id] = true
					}
				case kindRow:
					if _, ok := n.rows[target][id]; !ok && target != "" {
						if byTarget[target] == nil {
							byTarget[target] = map[string]bool{}
						}
						byTarget[target][id] = true
					}
				}
			}
		}
	}
	if err := n.lookup(members, n.members, "SELECT u.id AS id, COALESCE(NULLIF(u.name, ''), u.email, '') AS name FROM users u JOIN workspace_members m ON m.user = u.id AND m.workspace = {:ws} WHERE u.id IN (%s)"); err != nil {
		return err
	}
	if err := n.lookup(items, n.items, "SELECT id, name FROM items WHERE workspace = {:ws} AND deleted = '' AND id IN (%s)"); err != nil {
		return err
	}
	for target, ids := range byTarget {
		if err := n.loadRows(target, ids); err != nil {
			return err
		}
	}
	return nil
}

// lookup runs a name query (with %s for the bound ids) and stores what it finds; ids it does not find keep themselves.
func (n *exportNames) lookup(ids map[string]bool, into map[string]string, query string) error {
	list := make([]string, 0, len(ids))
	for id := range ids {
		into[id] = id
		list = append(list, id)
	}
	for start := 0; start < len(list); start += maxLoadIDsChunk {
		part := list[start:min(start+maxLoadIDsChunk, len(list))]
		params := dbx.Params{"ws": n.base.Workspace}
		marks := make([]string, len(part))
		for i, id := range part {
			key := fmt.Sprintf("n%d", i)
			params[key] = id
			marks[i] = "{:" + key + "}"
		}
		var found []struct {
			ID   string `db:"id"`
			Name string `db:"name"`
		}
		if err := n.app.DB().NewQuery(fmt.Sprintf(query, joinComma(marks))).Bind(params).All(&found); err != nil {
			return fmt.Errorf("name the ids of an export of %s: %w", n.base.ID, err)
		}
		for _, f := range found {
			if f.Name != "" {
				into[f.ID] = f.Name
			}
		}
	}
	return nil
}

// loadRows names related rows by their target base's primary value (shown as the grid shows it).
func (n *exportNames) loadRows(target string, ids map[string]bool) error {
	into := n.rows[target]
	if into == nil {
		into = map[string]string{}
		n.rows[target] = into
	}
	tb, seen := n.targets[target]
	if !seen {
		if t, err := LoadBase(n.app.DB(), target); err == nil && t.Workspace == n.base.Workspace {
			tb = t
		}
		n.targets[target] = tb
	}
	if tb == nil {
		for id := range ids {
			into[id] = id
		}
		return nil
	}
	list := make([]string, 0, len(ids))
	for id := range ids {
		into[id] = id
		list = append(list, id)
	}
	rows, err := ByIDs(n.app, tb, list, true)
	if err != nil {
		return fmt.Errorf("name the related rows of an export of %s: %w", n.base.ID, err)
	}
	primary := tb.primaryField()
	for _, r := range rows {
		if title := strings.TrimSpace(exportText(primary, rowValue(primary, r), false)); title != "" {
			into[r.ID] = title
		}
	}
	return nil
}

// named is the cell with its ids replaced by names (one or a list, as it was stored).
func (n *exportNames) named(f FieldDef, v json.RawMessage) json.RawMessage {
	kind := nameKindOf(f)
	if kind == kindNone || isNull(v) {
		return v
	}
	ids, list := idsOf(v)
	if ids == nil {
		return v
	}
	out := make([]string, len(ids))
	for i, id := range ids {
		name := id
		switch kind {
		case kindMember:
			name = orDefault(n.members[id], id)
		case kindItem:
			name = orDefault(itemTitle(n.items[id]), id)
		case kindRow:
			name = orDefault(n.rows[f.calc().Target][id], id)
		}
		out[i] = name
	}
	if !list && len(out) == 1 {
		return quoted(out[0])
	}
	b, _ := json.Marshal(out)
	return b
}

// nativeExtensions are the extensions of Drift's own types, which the app does not show after a name.
var nativeExtensions = map[string]bool{".dpage": true, ".dtasks": true, ".dboard": true, ".dbase": true, ".dsmart": true, ".dalbum": true, ".dsheet": true}

// itemTitle is an item's name as the app shows it: without the extension of a native type (".dpage").
func itemTitle(name string) string {
	if ext := path.Ext(name); nativeExtensions[strings.ToLower(ext)] {
		return strings.TrimSuffix(name, ext)
	}
	return name
}
