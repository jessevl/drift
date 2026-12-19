// @file copy.go
// @description Copies the live rows of a base to a copy of it, with their links, and the hook registration that connects it to the item copy.
// Used by: items.copy (through items.RegisterRowCopier).
//
// The copy keeps order, cells, clocks and the auto-number sequence, gives every row a new id, and maps parent rows and
// relations to the same base onto the new ids, then writes the copy's tree keys (tree.go). The base item's own counters were copied with its row, and they are
// right because only live rows are copied. History (`base_row_events`) and trashed rows stay with the original.
package bases

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
)

// RegisterHooks connects bases to the item tree (row copies with a copied base). Call once at startup.
func RegisterHooks(app core.App) {
	items.RegisterRowCopier(copyRows)
	registerCalcHooks(app)
	registerViewLocks(app)
	registerGroupFieldHook(app)
}

func copyRows(tx core.App, src, dst string) error {
	var workspace string
	if err := tx.DB().NewQuery("SELECT workspace FROM items WHERE id = {:id}").Bind(dbx.Params{"id": dst}).Row(&workspace); err != nil {
		return err
	}
	stamp := dbTime(clock())
	idMap := map[string]string{}
	var parents [][2]string
	lastOrder, lastID := "", ""
	for {
		var rows []dbRow
		err := tx.DB().NewQuery("SELECT " + rowColumns + " FROM base_rows WHERE base = {:b} AND deleted = '' AND (`order`, id) > ({:o}, {:i}) ORDER BY `order`, id LIMIT 500").
			Bind(dbx.Params{"b": src, "o": lastOrder, "i": lastID}).All(&rows)
		if err != nil {
			return fmt.Errorf("read rows to copy: %w", err)
		}
		if len(rows) == 0 {
			break
		}
		for _, d := range rows {
			id := core.GenerateDefaultRandomId()
			idMap[d.ID] = id
			_, err := tx.DB().NewQuery("INSERT INTO base_rows (id, created, updated, workspace, base, `order`, data, calc, hlc, parentRow, seq, bytes, search, deleted, createdBy, updatedBy, treeKey) " +
				"VALUES ({:id}, {:t}, {:t}, {:ws}, {:b}, {:o}, {:data}, {:calc}, {:hlc}, '', {:seq}, {:bytes}, {:search}, '', {:cb}, {:ub}, {:k})").
				Bind(dbx.Params{"id": id, "t": stamp, "ws": workspace, "b": dst, "o": d.Order, "data": d.Data, "calc": d.Calc, "hlc": d.HLC,
					"seq": d.Seq, "bytes": d.Bytes, "search": d.Search, "cb": d.CreatedBy, "ub": d.UpdatedBy, "k": treeSeg(d.Order, id)}).Execute()
			if err != nil {
				return fmt.Errorf("copy row %s: %w", d.ID, err)
			}
			if d.ParentRow != "" {
				parents = append(parents, [2]string{id, d.ParentRow}) // mapped below, once every row has an id
			}
			lastOrder, lastID = d.Order, d.ID
		}
	}
	for _, p := range parents {
		if parent, ok := idMap[p[1]]; ok {
			if _, err := tx.DB().NewQuery("UPDATE base_rows SET parentRow = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": parent, "id": p[0]}).Execute(); err != nil {
				return err
			}
		}
	}
	if len(parents) > 0 {
		if err := rebuildTreeKeys(tx.DB(), dst); err != nil {
			return err
		}
	}

	var links []struct {
		Field  string `db:"field"`
		Source string `db:"source"`
		Target string `db:"target"`
		Kind   string `db:"kind"`
	}
	if err := tx.DB().NewQuery("SELECT field, source, target, kind FROM base_links WHERE base = {:b}").Bind(dbx.Params{"b": src}).All(&links); err != nil {
		return fmt.Errorf("read links to copy: %w", err)
	}
	for _, l := range links {
		if l.Kind == tombKind {
			continue // a copy starts with nothing to restore
		}
		source, ok := idMap[l.Source]
		if !ok {
			continue // a link of a trashed row
		}
		target := l.Target
		if l.Kind == "r" {
			if mapped, ok := idMap[target]; ok {
				target = mapped
			}
		}
		if _, err := tx.DB().NewQuery("INSERT OR IGNORE INTO base_links (base, field, source, target, kind) VALUES ({:b}, {:f}, {:s}, {:t}, {:k})").
			Bind(dbx.Params{"b": dst, "f": l.Field, "s": source, "t": target, "k": l.Kind}).Execute(); err != nil {
			return err
		}
	}
	return nil
}
