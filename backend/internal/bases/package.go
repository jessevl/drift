// @file package.go
// @description Restores a base from an uploaded `.dbase` package, rows in chunks of 1,000, and clears a base's rows before a replacing upload.
// Used by: internal/uploads (upload, replace; WebDAV PUT goes through it).
//
// The writer side is internal/basepack (it must not import the item tree). Reading scans rows.ndjson line by line
// into ImportRows, so a 100,000-row upload never holds the rows in memory. Row ids are kept when free.
package bases

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/basepack"
	"drift/internal/items"
	"drift/internal/types/pkg"
)

// maxRowLine bounds one line of rows.ndjson: a row's data is limited to 200 KB, and the line adds a few fields.
const maxRowLine = 1 << 20

// ImportPackage writes the rows of an uploaded package into an existing base whose document is already stored.
func ImportPackage(app core.App, baseID, actor string, p *pkg.Package, progress func(done int64)) (*ImportReport, error) {
	b, err := LoadBase(app.DB(), baseID)
	if err != nil {
		return nil, err
	}
	if p.Rows == nil {
		return &ImportReport{}, nil
	}
	rc, err := p.Rows()
	if err != nil {
		return nil, fmt.Errorf("open rows.ndjson: %w", err)
	}
	defer rc.Close()
	sc := bufio.NewScanner(rc)
	sc.Buffer(make([]byte, 0, 64<<10), maxRowLine)
	line := 0
	next := func() (*ImportRow, error) {
		for sc.Scan() {
			line++
			text := bytes.TrimSpace(sc.Bytes())
			if len(text) == 0 {
				continue
			}
			var r basepack.Row
			if err := json.Unmarshal(text, &r); err != nil {
				return nil, fmt.Errorf("rows.ndjson line %d: %w", line, err)
			}
			return &ImportRow{ID: r.ID, Order: r.Order, ParentRow: r.ParentRow, Data: r.Data, Created: r.Created, Updated: r.Updated}, nil
		}
		if err := sc.Err(); err != nil {
			return nil, fmt.Errorf("read rows.ndjson: %w", err)
		}
		return nil, io.EOF
	}
	return ImportRows(app, b, actor, next, progress)
}

// ClearRows removes every row of a base (live and trashed) with its links and history, and zeroes the counters. A
// package that replaces a base starts from here.
func ClearRows(tx core.App, baseID string) error {
	var bytesGone int64
	if err := tx.DB().NewQuery("SELECT COALESCE(json_extract(meta, '$.rowBytes'), 0) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": baseID}).Row(&bytesGone); err != nil {
		return err
	}
	for _, table := range []string{"base_rows", "base_row_events", "base_links", "base_imports", "base_import_prev", "base_row_comments"} {
		if _, err := tx.DB().NewQuery("DELETE FROM " + table + " WHERE base = {:b}").Bind(dbx.Params{"b": baseID}).Execute(); err != nil {
			return fmt.Errorf("clear %s of %s: %w", table, baseID, err)
		}
	}
	if _, err := tx.DB().NewQuery("UPDATE items SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.rowCount', 0, '$.rowBytes', 0, '$.nextSeq', 1), size = size - {:b}, updated = {:u} WHERE id = {:id}").
		Bind(dbx.Params{"b": bytesGone, "u": dbTime(clock()), "id": baseID}).Execute(); err != nil {
		return err
	}
	if bytesGone != 0 {
		if err := items.AdjustAncestorsSize(tx, baseID, -bytesGone); err != nil {
			return err
		}
	}
	bumpEpoch(baseID)
	return items.RefreshBaseDerived(tx, baseID)
}
