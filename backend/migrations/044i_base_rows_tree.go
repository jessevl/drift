// @file 044i_base_rows_tree.go
// @description Migration 044i: adds `treeKey` to `base_rows` (the depth-first sort key of a row: its ancestors' and its own `<order>.<id>` segments joined by `/`) with the index `idx_base_rows_tree (base, treeKey, deleted)`, and backfills the key of every row.
// Used by: internal/bases (tree.go: tree windows, and the keys the batch write keeps). Idempotent; there is no down migration.
//
// The backfill reads each base's rows (trashed ones too, so a restore needs nothing) and computes the keys in Go: a row
// whose parent is gone, or that sits in a cycle of parents, starts a tree of its own. It runs for the bases that still
// have a row without a key, so a second run reads one index range and stops. The key rules are copied from
// internal/bases/tree.go on purpose: a migration keeps doing what it did when it was merged.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunBaseRowsTree, nil)
}

type treeRow044i struct {
	ID     string `db:"id"`
	Parent string `db:"parentRow"`
	Order  string `db:"order"`
}

// treeKeys044i computes the depth-first key of each row of one base.
func treeKeys044i(rows []treeRow044i) map[string]string {
	byID := make(map[string]*treeRow044i, len(rows))
	for i := range rows {
		byID[rows[i].ID] = &rows[i]
	}
	keys := make(map[string]string, len(rows))
	onPath := map[string]bool{}
	var keyOf func(r *treeRow044i) string
	keyOf = func(r *treeRow044i) string {
		if k, ok := keys[r.ID]; ok {
			return k
		}
		k := r.Order + "." + r.ID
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

// RunBaseRowsTree applies migration 044i; it is idempotent (the test runs it twice).
func RunBaseRowsTree(app core.App) error {
	rows, err := app.FindCollectionByNameOrId("base_rows")
	if err != nil {
		return fmt.Errorf("find base_rows: %w", err)
	}
	if rows.Fields.GetByName("treeKey") == nil {
		rows.Fields.Add(&core.TextField{Name: "treeKey"})
		rows.AddIndex("idx_base_rows_tree", false, "base, treeKey, deleted", "")
		if err := app.Save(rows); err != nil {
			return fmt.Errorf("add base_rows.treeKey: %w", err)
		}
	}
	db := app.DB()
	var bases []string
	if err := db.NewQuery("SELECT DISTINCT base FROM base_rows WHERE treeKey = ''").Column(&bases); err != nil {
		return fmt.Errorf("find bases without tree keys: %w", err)
	}
	for _, base := range bases {
		err := app.RunInTransaction(func(tx core.App) error {
			var list []treeRow044i
			if err := tx.DB().NewQuery("SELECT id, parentRow, `order` FROM base_rows WHERE base = {:b}").Bind(dbx.Params{"b": base}).All(&list); err != nil {
				return err
			}
			keys := treeKeys044i(list)
			for _, r := range list {
				if _, err := tx.DB().NewQuery("UPDATE base_rows SET treeKey = {:k} WHERE id = {:id}").Bind(dbx.Params{"k": keys[r.ID], "id": r.ID}).Execute(); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return fmt.Errorf("backfill the tree keys of %s: %w", base, err)
		}
	}
	return nil
}
