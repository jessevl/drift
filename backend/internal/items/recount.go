// @file recount.go
// @description Recomputes the counters of a whole workspace from scratch, for bulk loads (the seeder, the importer) and as the oracle that checks the incremental logic.
// Used by: internal/seed (drift seed-drive) and the tests; never by request paths, which only apply deltas.
//
// Definitions are those of counters.go. The pass is linear: every item adds its totals to its parent, deepest first.
package items

import (
	"fmt"
	"sort"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

// CounterMismatch is a folder whose stored counters differ from a recount.
type CounterMismatch struct {
	ID                      string
	Name                    string
	Size, NativeCount, Lazy [2]int64 // stored, recounted
	Child                   [2]int64
}

type recountRow struct {
	ID      string `db:"id"`
	Name    string `db:"name"`
	Type    string `db:"type"`
	Parent  string `db:"parent"`
	Size    int64  `db:"size"`
	DocSize int64  `db:"docSize"`
	Native  int64  `db:"nativeCount"`
	Lazy    int64  `db:"lazyCount"`
	Child   int64  `db:"childCount"`
	Hidden  bool   `db:"hidden"`
	Depth   int    `db:"depth"`
}

// recounted computes the counters every live folder of the workspace should have.
func recounted(app core.App, workspace string) (rows []recountRow, want []totals, root int64, err error) {
	err = app.DB().NewQuery(`SELECT id, name, type, parent, size, nativeCount, lazyCount, childCount, hidden,
			CASE WHEN type IN ('page', 'tasks', 'whiteboard', 'sheet', 'base') THEN COALESCE(length(CAST(doc AS BLOB)), 0) + CASE WHEN type = 'base' THEN COALESCE((SELECT SUM(bytes) FROM base_rows WHERE base = items.id AND deleted = ''), 0) ELSE 0 END ELSE 0 END AS docSize,
			length(path) - length(replace(path, '/', '')) AS depth
		FROM items WHERE workspace = {:ws} AND deleted = ''`).Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return nil, nil, 0, fmt.Errorf("load items of %s: %w", workspace, err)
	}

	index := make(map[string]int, len(rows))
	for i, r := range rows {
		index[r.ID] = i
	}
	order := make([]int, len(rows))
	for i := range order {
		order[i] = i
	}
	sort.Slice(order, func(a, b int) bool { return rows[order[a]].Depth > rows[order[b]].Depth })

	want = make([]totals, len(rows))
	for _, i := range order {
		r := rows[i]
		var contribution totals
		switch {
		case types.IsNative(r.Type):
			contribution = totals{size: r.DocSize, native: 1}
		case r.Type == types.TypeFile:
			contribution = totals{size: r.Size, lazy: 1}
			if r.Hidden {
				contribution.lazy = 0
			}
		case r.Type == types.TypeFolder:
			contribution = totals{size: want[i].size, native: want[i].native}
			if want[i].native == 0 {
				contribution.lazy = 1
			}
		}
		if !r.Hidden {
			contribution.child = 1
		}
		if p, ok := index[r.Parent]; ok && r.Parent != "" {
			want[p].size += contribution.size
			want[p].native += contribution.native
			want[p].lazy += contribution.lazy
			want[p].child += contribution.child
		} else if r.Parent == "" {
			root += contribution.child
		}
	}
	return rows, want, root, nil
}

// CheckCounters compares the stored counters of every live folder with a recount and returns the differences.
func CheckCounters(app core.App, workspace string) ([]CounterMismatch, error) {
	rows, want, _, err := recounted(app, workspace)
	if err != nil {
		return nil, err
	}
	var bad []CounterMismatch
	for i, r := range rows {
		if r.Type != types.TypeFolder {
			continue
		}
		if r.Size != want[i].size || r.Native != want[i].native || r.Lazy != want[i].lazy || r.Child != want[i].child {
			bad = append(bad, CounterMismatch{ID: r.ID, Name: r.Name,
				Size: [2]int64{r.Size, want[i].size}, NativeCount: [2]int64{r.Native, want[i].native}, Lazy: [2]int64{r.Lazy, want[i].lazy}, Child: [2]int64{r.Child, want[i].child}})
		}
	}
	return bad, nil
}

// Recount rewrites the counters of every live folder from scratch and returns how many folders changed.
// It touches neither `updated` nor realtime. Run it once after a bulk load that bypassed the hooks.
func Recount(app core.App, workspace string) (int, error) {
	rows, want, root, err := recounted(app, workspace)
	if err != nil {
		return 0, err
	}
	changed := 0
	err = app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery("UPDATE workspaces SET rootCount = {:n} WHERE id = {:id}").Bind(dbx.Params{"n": root, "id": workspace}).Execute(); err != nil {
			return fmt.Errorf("update root count of %s: %w", workspace, err)
		}
		for i, r := range rows {
			if r.Type != types.TypeFolder || (r.Size == want[i].size && r.Native == want[i].native && r.Lazy == want[i].lazy && r.Child == want[i].child) {
				continue
			}
			if _, err := tx.DB().NewQuery("UPDATE items SET size = {:s}, nativeCount = {:n}, lazyCount = {:l}, childCount = {:c} WHERE id = {:id}").
				Bind(dbx.Params{"s": want[i].size, "n": want[i].native, "l": want[i].lazy, "c": want[i].child, "id": r.ID}).Execute(); err != nil {
				return fmt.Errorf("update counters of %s: %w", r.ID, err)
			}
			changed++
		}
		return nil
	})
	return changed, err
}
