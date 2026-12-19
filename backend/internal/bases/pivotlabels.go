// @file pivotlabels.go
// @description Labels of a pivot's keys that are ids: option names, members by their name in the workspace, related rows by their primary value, pages and items by their name.
// Used by: pivot.go (pivotUncached); the aggregate's "Other" path reads the same keys.
//
// Names come from the export's lookups (exportnames.go), so a pivot names only what belongs to the base's workspace,
// as the grid does; an unknown id keeps no label and the client shows it as it is. Dates, numbers, checkboxes and
// text need no label (the client formats them).
package bases

import "ganigeorgiev.com/pocketbase/pocketbase/core"

// label fills the labels of the id keys of every dimension.
func (p *pivotPlan) label(app core.App, res *PivotResult) error {
	names := newExportNames(app, p.b)
	dims := append(append([]PivotDimResult{}, res.RowDims...), res.ColDims...)
	for i, d := range p.dims {
		out := dims[i].Keys
		ids := map[string]bool{}
		for _, k := range out {
			if s, ok := k.Value.(string); ok && s != "" {
				ids[s] = true
			}
		}
		if len(ids) == 0 {
			continue
		}
		byID := map[string]string{}
		switch d.fd.Type {
		case TypeSelect, TypeStatus, TypeMultiSelect:
			for _, o := range d.fd.options() {
				byID[o.ID] = o.Name
			}
		default:
			switch nameKindOf(d.fd) {
			case kindMember:
				if err := names.lookup(ids, names.members, "SELECT u.id AS id, COALESCE(NULLIF(u.name, ''), u.email, '') AS name FROM users u JOIN workspace_members m ON m.user = u.id AND m.workspace = {:ws} WHERE u.id IN (%s)"); err != nil {
					return err
				}
				byID = names.members
			case kindItem:
				if err := names.lookup(ids, names.items, "SELECT id, name FROM items WHERE workspace = {:ws} AND deleted = '' AND id IN (%s)"); err != nil {
					return err
				}
				for id, name := range names.items {
					byID[id] = itemTitle(name)
				}
			case kindRow:
				target := d.fd.calc().Target
				if target == "" {
					continue
				}
				if err := names.loadRows(target, ids); err != nil {
					return err
				}
				byID = names.rows[target]
			}
		}
		for j, k := range out {
			if s, ok := k.Value.(string); ok {
				if name, ok := byID[s]; ok && name != s {
					out[j].Label = name
				}
			}
		}
	}
	return nil
}
