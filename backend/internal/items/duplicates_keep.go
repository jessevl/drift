// @file duplicates_keep.go
// @description Keeping one photo of a group of look-alikes: the favourite flags and album places of the others move to the kept photo, then the others go to the trash (Undo restores them); "not duplicates" pairs; the counts of the three tabs.
// Used by: POST /api/duplicates/keep, POST /api/duplicates/dismiss and GET /api/duplicates/summary (similar_routes.go), duplicates.go (KeepOne).
package items

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// moveMemberships gives the kept photo the favourite flags and album places of the photos about to be trashed, so
// cleaning up never empties an album or loses a favourite. In an album that holds both, the kept photo's own place stays.
func moveMemberships(app core.App, keep string, others []string) error {
	if len(others) == 0 {
		return nil
	}
	return app.RunInTransaction(func(tx core.App) error {
		in, params := inClause("item", others)
		var users []string
		if err := tx.DB().NewQuery("SELECT DISTINCT user FROM user_item_state WHERE starred = 1 AND " + in).Bind(params).Column(&users); err != nil {
			return err
		}
		stamp := dbTime(now())
		for _, u := range users {
			if _, err := tx.DB().NewQuery(`INSERT INTO user_item_state (id, created, updated, user, item, starred, offline, lastOpened)
				VALUES ({:id}, {:now}, {:now}, {:user}, {:item}, 1, 0, '') ON CONFLICT (user, item) DO UPDATE SET starred = 1, updated = {:now}`).
				Bind(dbx.Params{"id": newID(), "now": stamp, "user": u, "item": keep}).Execute(); err != nil {
				return err
			}
		}
		// One statement moves every membership the kept photo does not have yet; the rest are dropped with the trashed copies.
		in, params = inClause("item", others)
		params["keep"] = keep
		if _, err := tx.DB().NewQuery("UPDATE OR IGNORE album_items SET item = {:keep} WHERE " + in).Bind(params).Execute(); err != nil {
			return err
		}
		in, params = inClause("item", others)
		_, err := tx.DB().NewQuery("DELETE FROM album_items WHERE " + in).Bind(params).Execute()
		return err
	})
}

// KeepOthers trashes the other members of a group of look-alikes (they must be live files of the kept photo's
// workspace) after moving their favourites and album places. It returns the trashed ids and their parents.
func KeepOthers(app core.App, keep string, others []string) (workspace string, trashed, parents []string, err error) {
	r, err := loadRow(app.DB(), keep)
	if err != nil {
		return "", nil, nil, err
	}
	if !r.live() || r.Type != "file" {
		return "", nil, nil, errInvalid("Only a live file can be kept")
	}
	rows, err := loadRows(app.DB(), others)
	if err != nil {
		return "", nil, nil, err
	}
	var ids []string
	for _, id := range others {
		o, ok := rows[id]
		if !ok || id == keep {
			continue
		}
		if o.Workspace != r.Workspace || !o.live() || o.Type != "file" {
			return "", nil, nil, errInvalid("Every photo of a group must be a live file of the same workspace")
		}
		ids = append(ids, id)
	}
	if err := moveMemberships(app, keep, ids); err != nil {
		return "", nil, nil, err
	}
	for _, id := range ids {
		if _, err := SoftDelete(app, id); err != nil {
			return "", nil, nil, err
		}
		trashed = append(trashed, id)
		parents = append(parents, rows[id].Parent)
	}
	return r.Workspace, trashed, parents, nil
}

// maxDismissedGroup bounds the members of one "not duplicates" call (the pairs grow with the square).
const maxDismissedGroup = 60

// DismissGroup records that the photos are not duplicates of each other. It returns how many pairs were stored.
func DismissGroup(app core.App, workspace string, ids []string) (int, error) {
	if len(ids) < 2 || len(ids) > maxDismissedGroup {
		return 0, errInvalid("Name between 2 and 60 photos")
	}
	rows, err := loadRows(app.DB(), ids)
	if err != nil {
		return 0, err
	}
	for _, id := range ids {
		if o, ok := rows[id]; !ok || o.Workspace != workspace {
			return 0, errInvalid("Every photo must belong to the workspace")
		}
	}
	n := 0
	err = app.RunInTransaction(func(tx core.App) error {
		for i := range ids {
			for j := i + 1; j < len(ids); j++ {
				k := pairKey(ids[i], ids[j])
				res, err := tx.DB().NewQuery("INSERT OR IGNORE INTO dupe_dismissed (workspace, a, b) VALUES ({:ws}, {:a}, {:b})").
					Bind(dbx.Params{"ws": workspace, "a": k[0], "b": k[1]}).Execute()
				if err != nil {
					return err
				}
				if c, _ := res.RowsAffected(); c > 0 {
					n++
				}
			}
		}
		return nil
	})
	return n, err
}

// KindSummary is the size of one tab.
type KindSummary struct {
	Groups int     `json:"groups"`
	Bytes  float64 `json:"bytes"`
}

// DuplicateSummary is what the tab counts and the status line show.
type DuplicateSummary struct {
	Identical KindSummary `json:"identical"`
	Same      KindSummary `json:"same"`
	Similar   KindSummary `json:"similar"`
	// Capped is set when a kind has more groups than the scan counts (summaryGroupCap).
	Capped bool `json:"capped"`
}

// summaryGroupCap bounds the groups counted per kind, so the counts of a huge library cost a bounded scan.
const summaryGroupCap = 2000

// SummarizeDuplicates counts the groups of each kind and the bytes keeping the suggested copies would free. Identical
// files share one stored blob, so trashing them frees no storage and they add no bytes.
func SummarizeDuplicates(app core.App, workspace string) (*DuplicateSummary, error) {
	out := &DuplicateSummary{}
	cursor := ""
	for out.Identical.Groups < summaryGroupCap {
		page, err := ListDuplicates(app, workspace, "", cursor, "100")
		if err != nil {
			return nil, err
		}
		out.Identical.Groups += len(page.Groups)
		if page.NextCursor == nil {
			break
		}
		cursor = *page.NextCursor
	}
	out.Capped = out.Identical.Groups >= summaryGroupCap
	for _, kind := range []struct {
		sum  *KindSummary
		page func(core.App, string, string, int) (*PhotoGroupPage, error)
	}{{&out.Same, SamePhotoGroups}, {&out.Similar, SimilarGroups}} {
		cursor := ""
		for kind.sum.Groups < summaryGroupCap {
			page, err := kind.page(app, workspace, cursor, 100)
			if err != nil {
				return nil, err
			}
			for _, g := range page.Groups {
				kind.sum.Groups++
				kind.sum.Bytes += g.Bytes
			}
			if page.NextCursor == nil {
				break
			}
			cursor = *page.NextCursor
		}
		out.Capped = out.Capped || kind.sum.Groups >= summaryGroupCap
	}
	return out, nil
}
