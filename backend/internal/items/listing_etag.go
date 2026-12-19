// @file listing_etag.go
// @description The validator (ETag) of a folder listing, so a client that holds a copy can revalidate with one cheap request and get 304.
// Used by: the listing endpoint (routes.go), the thumbnail and extraction jobs (TouchListings).
//
// The validator is a hash of the request (sort, filters, shape, cursor) and of what a listing depends on: the
// folder's `updated` time and counters (`nativeCount`, `lazyCount`, `size` change whenever a child is added, removed,
// moved, trashed or restored, which are SQL statements that leave `updated` alone), the newest `updated` among its
// children (renames, colors, tags and edits) and an in-memory epoch for background work that changes listed fields
// without touching `updated` (thumbnails, extracted dates). Everything but the last is read from the folder row and one
// index entry, so the check stays cheap for a folder of 50,000 items.
package items

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
)

// listingEpochs counts background changes per folder. The boot nonce makes a restart look like a change to every
// client, so a counter that went back to zero can never match an old validator.
var (
	listingEpochs sync.Map // folder id -> *atomic.Uint64
	bootNonce     = security.RandomString(8)
)

// TouchListings records that a listed field of items in these folders changed without `updated` changing, so cached
// listings of them are revalidated. "" is the workspace root.
func TouchListings(workspace string, folders ...string) {
	MediaChanged(workspace)
	bumpListingEpoch(workspace, folders...)
}

// bumpListingEpoch gives the listings of these folders a new validator, without touching the media caches.
func bumpListingEpoch(workspace string, folders ...string) {
	for _, f := range folders {
		c, _ := listingEpochs.LoadOrStore(workspace+":"+f, new(atomic.Uint64))
		c.(*atomic.Uint64).Add(1)
	}
}

func listingEpoch(workspace, folder string) uint64 {
	if c, ok := listingEpochs.Load(workspace + ":" + folder); ok {
		return c.(*atomic.Uint64).Load()
	}
	return 0
}

// ListingETag returns the validator of the listing a request would produce. `now` joins it when a filter depends on
// the clock ("modified this week"), by the hour.
func ListingETag(app core.App, p ListParams) (string, error) {
	var parts []string
	if p.Parent != "" {
		var f struct {
			Updated     string  `db:"updated"`
			NativeCount float64 `db:"nativeCount"`
			LazyCount   float64 `db:"lazyCount"`
			Size        float64 `db:"size"`
			Index       string  `db:"index"`
		}
		if err := app.DB().NewQuery("SELECT updated, nativeCount, lazyCount, size, `index` FROM items WHERE id = {:id}").
			Bind(dbx.Params{"id": p.Parent}).One(&f); err != nil {
			return "", err
		}
		parts = append(parts, f.Updated, fmt.Sprint(f.NativeCount, f.LazyCount, f.Size), f.Index)
	} else {
		// The workspace root has no row: count its children (a root holds few) instead.
		var r struct {
			N int `db:"n"`
		}
		if err := app.DB().NewQuery("SELECT COUNT(*) AS n FROM items WHERE workspace = {:ws} AND parent = '' AND deleted = '' AND hidden = 0").
			Bind(dbx.Params{"ws": p.Workspace}).One(&r); err != nil {
			return "", err
		}
		parts = append(parts, fmt.Sprint(r.N))
	}
	var newest struct {
		Updated *string `db:"u"`
	}
	if err := app.DB().NewQuery("SELECT MAX(updated) AS u FROM items WHERE workspace = {:ws} AND parent = {:parent}").
		Bind(dbx.Params{"ws": p.Workspace, "parent": p.Parent}).One(&newest); err != nil {
		return "", err
	}
	if newest.Updated != nil {
		parts = append(parts, *newest.Updated)
	}
	parts = append(parts, bootNonce, fmt.Sprint(listingEpoch(p.Workspace, p.Parent)))
	if p.Filters.ModifiedSince != "" {
		parts = append(parts, p.Filters.ModifiedSince[:13]) // the hour
	}

	sum := sha256.Sum256([]byte(strings.Join(append(parts, requestKey(p)), "|")))
	return `"` + hex.EncodeToString(sum[:12]) + `"`, nil
}

// requestKey names everything of the request that changes the response.
func requestKey(p ListParams) string {
	f := p.Filters
	return strings.Join([]string{
		p.Sort, fmt.Sprint(p.Desc), fmt.Sprint(p.Mixed), p.Cursor, fmt.Sprint(p.Limit), shapeOf(p),
		strings.Join(p.Types, ","), strings.Join(f.Exts, ","), strings.Join(f.Kinds, ","), strings.Join(f.By, ","), strings.Join(f.Tags, ","),
		fmt.Sprint(f.ModifiedSince != ""),
	}, ";")
}
