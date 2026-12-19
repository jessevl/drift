// @file bases.go
// @description What the item tree knows about bases (`.dbase`): the counters in `items.meta`, the document cap, the page, item and attachment references that rows add to `item_links` and `item_assets`, and the hook that copies rows with a copied base.
// Used by: the item hooks, copy, internal/bases (AdjustAncestorsSize, RefreshBaseDerived, RegisterRowCopier).
//
// The rows themselves are `base_rows` and belong to internal/bases, which imports this package and not the other way
// round. A base's `size` is len(doc) plus the bytes of its live rows; `meta` holds `rowCount`, `rowBytes` and `nextSeq`
// and is changed only by SQL deltas in the row writes, never from a loaded record.
package items

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/assets"
)

// MaxBaseDoc is the largest schema-and-views document a base may have.
const MaxBaseDoc = 500_000

func newBaseMeta() string { return `{"rowCount":0,"rowBytes":0,"nextSeq":1}` }

func checkBaseDoc(rec *core.Record) error {
	if n := len(docString(rec)); n > MaxBaseDoc {
		return errInvalid("The base's fields and views are too large (%d bytes; the limit is %d)", n, MaxBaseDoc)
	}
	return nil
}

// baseRowBytesOf reads rowBytes from a meta document.
func baseRowBytesOf(meta string) int64 {
	var m struct {
		RowBytes int64 `json:"rowBytes"`
	}
	_ = json.Unmarshal([]byte(meta), &m)
	return m.RowBytes
}

// baseMetaOf loads the stored meta of a base, falling back to the empty counters.
func baseMetaOf(tx core.App, id string) string {
	var meta string
	if err := tx.DB().NewQuery("SELECT COALESCE(meta, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&meta); err != nil || strings.TrimSpace(meta) == "" {
		return newBaseMeta()
	}
	return meta
}

// AdjustAncestorsSize changes the size of every folder above the item by delta (rows were added or removed). The item's
// own size is the caller's business.
func AdjustAncestorsSize(app core.App, id string, delta int64) error {
	r, err := loadRow(app.DB(), id)
	if err != nil {
		return err
	}
	return adjustSize(app, ancestorsOf(r.Path), delta)
}

// baseLinkTargets lists the item ids the page and item cells of a base's rows point at.
func baseLinkTargets(tx core.App, base string) []string {
	var ids []string
	if err := tx.DB().NewQuery("SELECT DISTINCT target FROM base_links WHERE base = {:b} AND kind = 'i'").Bind(dbx.Params{"b": base}).Column(&ids); err != nil {
		return nil
	}
	out := ids[:0]
	for _, id := range ids {
		if linkTargetPattern.MatchString(id) {
			out = append(out, id)
		}
	}
	return out
}

func mergeTargets(a, b []string) []string {
	seen := make(map[string]bool, len(a)+len(b))
	for _, id := range a {
		seen[id] = true
	}
	for _, id := range b {
		seen[id] = true
	}
	out := make([]string, 0, len(seen))
	for id := range seen {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// baseAssetText is the attachments of a base's rows as JSON strings ("asset:<sha>"), appended to the document text
// item_assets is derived from. It is empty for every other type.
func baseAssetText(tx core.App, rec *core.Record) string {
	if rec.GetString("type") != "base" {
		return ""
	}
	var shas []string
	if err := tx.DB().NewQuery("SELECT DISTINCT target FROM base_links WHERE base = {:b} AND kind = 'a'").Bind(dbx.Params{"b": rec.Id}).Column(&shas); err != nil || len(shas) == 0 {
		return ""
	}
	parts := make([]string, len(shas))
	for i, sha := range shas {
		parts[i] = `"asset:` + sha + `"`
	}
	return "\n[" + strings.Join(parts, ",") + "]"
}

// RefreshBaseDerived rebuilds item_links and item_assets of a base from its document and its rows' links. The row
// writes call it after a batch that touched page, item or attachment cells.
func RefreshBaseDerived(tx core.App, id string) error {
	rec, err := tx.FindRecordById("items", id)
	if err != nil {
		return fmt.Errorf("load base %s: %w", id, err)
	}
	if err := rebuildLinks(tx, id, rec.GetString("workspace"), docString(rec)); err != nil {
		return err
	}
	return assetsRebuild(tx, rec)
}

func assetsRebuild(tx core.App, rec *core.Record) error {
	return assets.Rebuild(tx, rec.Id, rec.GetString("workspace"), referencedJSON(tx, rec), now())
}

// RowCopier copies the rows of a copied base: src and dst are base item ids in the same transaction.
type RowCopier func(tx core.App, src, dst string) error

var (
	copierMu sync.RWMutex
	copier   RowCopier
)

// RegisterRowCopier sets the function that copies a base's rows when the base is copied (internal/bases).
func RegisterRowCopier(fn RowCopier) {
	copierMu.Lock()
	defer copierMu.Unlock()
	copier = fn
}

func copyBaseRows(tx core.App, src, dst string) error {
	copierMu.RLock()
	fn := copier
	copierMu.RUnlock()
	if fn == nil {
		return nil
	}
	return fn(tx, src, dst)
}

// dropBaseIndexes removes the hot field indexes (idx_br_<base>_<field>) of the bases matching cond, which is about to be
// purged. Index names are built from item ids and field ids that matched the id patterns when they were created.
func dropBaseIndexes(tx core.App, cond string, params dbx.Params) error {
	var ids []string
	if err := tx.DB().NewQuery("SELECT id FROM items WHERE type = 'base' AND (" + cond + ")").Bind(params).Column(&ids); err != nil {
		return err
	}
	for _, id := range ids {
		prefix := "idx_br_" + id + "_"
		var names []string
		if err := tx.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'index' AND substr(name, 1, {:n}) = {:p}").Bind(dbx.Params{"n": len(prefix), "p": prefix}).Column(&names); err != nil {
			return err
		}
		for _, name := range names {
			if !hotIndexName.MatchString(name) {
				continue
			}
			if _, err := tx.DB().NewQuery("DROP INDEX IF EXISTS " + name).Execute(); err != nil {
				return err
			}
		}
	}
	return nil
}

var hotIndexName = regexp.MustCompile(`^idx_br_[a-z0-9]{15}_[A-Za-z0-9_]{1,40}$`)
