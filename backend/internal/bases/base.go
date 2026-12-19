// @file base.go
// @description Loading a base item for the endpoints, and the per-base rows epoch that caches (counts, windows) are keyed on.
// Used by: routes, batch, query.
package bases

import (
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/types"
)

// Base is the part of a base item the row code needs.
type Base struct {
	ID        string
	Workspace string
	Name      string
	Doc       *Doc
	RowCount  int64
	rawDoc    string // the document as stored, for cache keys that must change with the schema or a view
}

type baseItem struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Name      string `db:"name"`
	Type      string `db:"type"`
	Deleted   string `db:"deleted"`
	Doc       string `db:"doc"`
	RowCount  int64  `db:"rowCount"`
}

// LoadBase reads a live base item. It returns a 404 error for anything else, so a trashed base and a non-base item look alike.
func LoadBase(db dbx.Builder, id string) (*Base, error) {
	var it baseItem
	err := db.NewQuery("SELECT id, workspace, name, type, deleted, COALESCE(doc, '') AS doc, COALESCE(json_extract(meta, '$.rowCount'), 0) AS rowCount FROM items WHERE id = {:id}").
		Bind(dbx.Params{"id": id}).One(&it)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && (it.Type != types.TypeBase || it.Deleted != "")) {
		return nil, router.NewNotFoundError("Base not found", nil)
	}
	if err != nil {
		return nil, fmt.Errorf("load base %s: %w", id, err)
	}
	doc, err := ParseDoc(it.Doc)
	if err != nil {
		return nil, router.NewBadRequestError("The base's schema cannot be read: "+err.Error(), nil)
	}
	doc.selfID = it.ID
	return &Base{ID: it.ID, Workspace: it.Workspace, Name: it.Name, Doc: doc, RowCount: it.RowCount, rawDoc: it.Doc}, nil
}

// epochs counts the writes of each base in this process. The epoch string starts with the process start time, so a
// client holding an epoch from before a restart never mistakes it for a current one.
var (
	epochMu    sync.Mutex
	epochs     = map[string]*atomic.Int64{}
	epochStart = strconv.FormatInt(time.Now().UnixMilli(), 36)
)

func counterOf(base string) *atomic.Int64 {
	epochMu.Lock()
	defer epochMu.Unlock()
	c := epochs[base]
	if c == nil {
		c = &atomic.Int64{}
		epochs[base] = c
	}
	return c
}

func bumpEpoch(base string) { counterOf(base).Add(1) }

func epochOf(base string) string {
	return epochStart + "." + strconv.FormatInt(counterOf(base).Load(), 36)
}
