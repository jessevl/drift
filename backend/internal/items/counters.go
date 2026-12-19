// @file counters.go
// @description Incremental subtree counters: size, nativeCount and lazyCount change by deltas along an item's ancestors, never by COUNT(*).
// Used by: create/update hooks, move, copy, trash, page folders.
//
// Definitions (live items only):
//   - size:        total bytes of the subtree (a native item's size is its document length)
//   - nativeCount: native items in the subtree (folders only)
//   - lazyCount:   direct children that are files, or folders without native items (folders only)
//   - childCount:  live, visible direct children of any kind (folders only); the workspace's own count of root items
//     is workspaces.rootCount
//
// lazyCount depends on the children's nativeCount, so a delta that moves an ancestor's nativeCount across zero also
// changes the lazyCount of that ancestor's parent. applyDelta handles that.
package items

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/realtime"
	"drift/internal/types"
)

// totals is what one item contributes to the folders above it.
type totals struct {
	size   int64 // bytes
	native int64 // native items in the subtree (1 for a native item itself)
	lazy   int64 // 1 when the item counts toward its parent's lazyCount
	child  int64 // 1 when the item counts toward its parent's childCount (hidden junk does not)
	// workspace receives the root count when the item sits at the workspace root.
	workspace string
}

// totalsOf computes the contribution of an item from its own columns.
func totalsOf(r *row) totals {
	t := totals{size: r.Size, workspace: r.Workspace}
	if !r.Hidden {
		t.child = 1
	}
	switch {
	case r.isNative():
		t.native = 1
	case r.isFolder():
		t.native = r.NativeCount
		if r.NativeCount == 0 {
			t.lazy = 1
		}
	case r.Type == types.TypeFile && !r.Hidden: // WebDAV client junk is stored but not counted
		t.lazy = 1
	}
	return t
}

// addSubtree adds an item's totals to its ancestors.
func addSubtree(app core.App, ancestors []string, t totals) error {
	return applyDelta(app, ancestors, +1, t)
}

// removeSubtree subtracts an item's totals from its ancestors.
func removeSubtree(app core.App, ancestors []string, t totals) error {
	return applyDelta(app, ancestors, -1, t)
}

// adjustSize changes the size of every ancestor by delta (a native item's document changed length).
func adjustSize(app core.App, ancestors []string, delta int64) error {
	return applyDelta(app, ancestors, +1, totals{size: delta})
}

// applyDelta applies sign*t to the ancestors (outermost first) in a few statements: one read, one update for
// size and nativeCount, and one update per ancestor whose lazyCount changes.
func applyDelta(app core.App, ancestors []string, sign int64, t totals) error {
	if t.size == 0 && t.native == 0 && t.lazy == 0 && t.child == 0 {
		return nil
	}
	db := app.DB()
	if len(ancestors) == 0 { // a root item: only the workspace's root count has anything to learn
		if t.child == 0 || t.workspace == "" {
			return nil
		}
		_, err := db.NewQuery("UPDATE workspaces SET rootCount = rootCount + {:d} WHERE id = {:id}").Bind(dbx.Params{"d": sign * t.child, "id": t.workspace}).Execute()
		return err
	}
	ds, dn := sign*t.size, sign*t.native

	lazy := map[string]int64{}
	if dn != 0 {
		in, params := inClause("id", ancestors)
		var counts []struct {
			ID          string `db:"id"`
			NativeCount int64  `db:"nativeCount"`
		}
		if err := db.NewQuery("SELECT id, nativeCount FROM items WHERE " + in).Bind(params).All(&counts); err != nil {
			return err
		}
		before := make(map[string]int64, len(counts))
		for _, c := range counts {
			before[c.ID] = c.NativeCount
		}
		for i := 1; i < len(ancestors); i++ { // the outermost ancestor's parent is the workspace root, which has no row
			was, now := before[ancestors[i]], before[ancestors[i]]+dn
			switch {
			case was == 0 && now > 0: // stopped being a "lazy" folder
				lazy[ancestors[i-1]]--
			case was > 0 && now == 0:
				lazy[ancestors[i-1]]++
			}
		}
	}
	lazy[ancestors[len(ancestors)-1]] += sign * t.lazy
	defer bumpAncestorListings(app, ancestors, t.workspace)

	if t.child != 0 {
		if _, err := db.NewQuery("UPDATE items SET childCount = childCount + {:d} WHERE id = {:id}").Bind(dbx.Params{"d": sign * t.child, "id": ancestors[len(ancestors)-1]}).Execute(); err != nil {
			return err
		}
	}
	if ds != 0 || dn != 0 {
		in, params := inClause("id", ancestors)
		params["ds"], params["dn"] = ds, dn
		if _, err := db.NewQuery("UPDATE items SET size = size + {:ds}, nativeCount = nativeCount + {:dn} WHERE " + in).Bind(params).Execute(); err != nil {
			return err
		}
	}
	for id, d := range lazy {
		if d == 0 {
			continue
		}
		if _, err := db.NewQuery("UPDATE items SET lazyCount = lazyCount + {:d} WHERE id = {:id}").Bind(dbx.Params{"d": d, "id": id}).Execute(); err != nil {
			return err
		}
	}
	return nil
}

// bumpAncestorListings tells cached listings that the counters of the ancestors changed. A folder's listing validator
// reads the folder's own counters, but the listing of its parent shows them on the folder's row ("200 items", 1.7 KB)
// and would answer 304 with the old numbers; so every ancestor's parent listing (the root's included) gets a new epoch.
func bumpAncestorListings(app core.App, ancestors []string, workspace string) {
	if len(ancestors) == 0 {
		return
	}
	if workspace == "" {
		if err := app.DB().NewQuery("SELECT workspace FROM items WHERE id = {:id}").Bind(dbx.Params{"id": ancestors[0]}).Row(&workspace); err != nil || workspace == "" {
			return
		}
	}
	parents := append([]string{""}, ancestors[:len(ancestors)-1]...)
	bumpListingEpoch(workspace, parents...)
	realtime.NotifyFolders(app, workspace, parents...) // an open client reloads the row it shows
}
