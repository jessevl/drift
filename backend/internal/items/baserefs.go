// @file baserefs.go
// @description Incremental upkeep of what a base's rows reference: the page and item links (`item_links`) and the attachments (`item_assets`) a row write added or removed, without rereading every link of the base.
// Used by: internal/bases (the row batch, after rows changed page, item or attachment cells).
//
// RefreshBaseDerived rebuilds both from scratch (two SELECT DISTINCT over all of the base's base_links and the
// document's references), which an import or a package upload needs once. A row write changes a handful of
// references: an added one is inserted if the base does not hold it yet, a removed one is dropped only when no other
// row of the base and nothing in the document still holds it (one index probe each, idx_base_links_target).
package items

import (
	"slices"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/assets"
	"drift/internal/blobs"
)

// BaseRef is one reference of a row: kind 'i' (a page or item id) or 'a' (an attachment's blob sha256).
type BaseRef struct {
	Kind   string
	Target string
}

// ApplyBaseRefs brings item_links and item_assets of a base up to date after rows added and removed references. A
// target may be in both lists (one row dropped it, another added it); the end state is checked, not the difference.
func ApplyBaseRefs(tx core.App, base string, added, removed []BaseRef) error {
	if len(added) == 0 && len(removed) == 0 {
		return nil
	}
	rec, err := tx.FindRecordById("items", base)
	if err != nil {
		return err
	}
	workspace := rec.GetString("workspace")
	var docLinks, docAssets []string // what the document itself references, computed once if needed
	docRefsLoaded := false
	docRefs := func() {
		if !docRefsLoaded {
			docLinks = LinkTargets(docString(rec))
			cover := rec.GetString("cover")
			docAssets = assets.References(docString(rec) + "\n" + cover)
			docRefsLoaded = true
		}
	}
	stillHeld := func(ref BaseRef) (bool, error) {
		var n int
		if err := tx.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM base_links WHERE target = {:t} AND base = {:b} AND kind = {:k} LIMIT 1)").
			Bind(dbx.Params{"t": ref.Target, "b": base, "k": ref.Kind}).Row(&n); err != nil {
			return false, err
		}
		if n > 0 {
			return true, nil
		}
		docRefs()
		if ref.Kind == "i" {
			return slices.Contains(docLinks, ref.Target), nil
		}
		return slices.Contains(docAssets, ref.Target), nil
	}
	for _, ref := range dedupeRefs(added) {
		if err := addBaseRef(tx, base, workspace, ref); err != nil {
			return err
		}
	}
	for _, ref := range dedupeRefs(removed) {
		held, err := stillHeld(ref)
		if err != nil {
			return err
		}
		if !held {
			if err := dropBaseRef(tx, base, ref); err != nil {
				return err
			}
		}
	}
	return nil
}

func dedupeRefs(refs []BaseRef) []BaseRef {
	seen := map[BaseRef]bool{}
	out := refs[:0:0]
	for _, r := range refs {
		if !seen[r] && (r.Kind == "a" || linkTargetPattern.MatchString(r.Target)) {
			seen[r] = true
			out = append(out, r)
		}
	}
	return out
}

func addBaseRef(tx core.App, base, workspace string, ref BaseRef) error {
	switch ref.Kind {
	case "i":
		_, err := tx.DB().NewQuery(`INSERT INTO item_links (id, workspace, source, target) SELECT {:id}, {:ws}, {:s}, {:t}
			WHERE NOT EXISTS (SELECT 1 FROM item_links WHERE source = {:s} AND target = {:t})`).
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "ws": workspace, "s": base, "t": ref.Target}).Execute()
		return err
	case "a":
		var have int
		if err := tx.DB().NewQuery("SELECT COUNT(*) FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:i} AND b.sha256 = {:sha}").
			Bind(dbx.Params{"i": base, "sha": ref.Target}).Row(&have); err != nil {
			return err
		}
		if have > 0 {
			return nil
		}
		blobID, err := blobs.EnsureRow(tx, workspace, ref.Target, now())
		if err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery("INSERT INTO item_assets (id, item, blob) VALUES ({:id}, {:item}, {:blob})").
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "item": base, "blob": blobID}).Execute(); err != nil {
			return err
		}
		return blobs.AdjustRef(tx, blobID, +1, now())
	}
	return nil
}

func dropBaseRef(tx core.App, base string, ref BaseRef) error {
	switch ref.Kind {
	case "i":
		_, err := tx.DB().NewQuery("DELETE FROM item_links WHERE source = {:s} AND target = {:t}").Bind(dbx.Params{"s": base, "t": ref.Target}).Execute()
		return err
	case "a":
		var ids []string
		if err := tx.DB().NewQuery("SELECT a.blob FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:i} AND b.sha256 = {:sha}").
			Bind(dbx.Params{"i": base, "sha": ref.Target}).Column(&ids); err != nil {
			return err
		}
		for _, blobID := range ids {
			if _, err := tx.DB().NewQuery("DELETE FROM item_assets WHERE item = {:i} AND blob = {:b}").Bind(dbx.Params{"i": base, "b": blobID}).Execute(); err != nil {
				return err
			}
			if err := blobs.AdjustRef(tx, blobID, -1, now()); err != nil {
				return err
			}
		}
	}
	return nil
}
