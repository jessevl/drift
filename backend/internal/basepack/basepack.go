// @file basepack.go
// @description Streams a base as its `.dbase` zip package: manifest.json, doc.json, rows.ndjson read by keyset 1,000 rows at a time, and the attachment blobs.
// Used by: internal/export (downloads, workspace export, WebDAV) and internal/bases (the reader side, the package row shape).
//
// This is a package of its own, small on purpose: internal/export is imported by the blob store, so the writer cannot
// live next to the row code (which imports the item tree and the blob store). It reads `base_rows` with plain SQL.
// The zip size is not known up front, so downloads are chunked.
package basepack

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
	"drift/internal/types/pkg"
)

// Row is one line of rows.ndjson.
type Row struct {
	ID        string                     `json:"id"`
	Order     string                     `json:"order"`
	ParentRow string                     `json:"parentRow"`
	Data      map[string]json.RawMessage `json:"data"`
	Created   string                     `json:"created"`
	Updated   string                     `json:"updated"`
}

type manifest struct {
	Format  string          `json:"format"`
	Version int             `json:"version"`
	Meta    json.RawMessage `json:"meta"`
}

// Write streams the base d.ID as a package. d carries the manifest meta, the document and the assets to include.
func Write(w io.Writer, db dbx.Builder, d pkg.Document, src pkg.AssetSource) error {
	def, ok := types.ByType(types.TypeBase)
	if !ok {
		return errors.New("the base type is not registered")
	}
	zw := zip.NewWriter(w)

	meta := d.Meta
	if len(meta) == 0 {
		meta = json.RawMessage(`{}`)
	}
	mf, err := json.Marshal(manifest{Format: def.Format, Version: def.FormatVersion, Meta: meta})
	if err != nil {
		return err
	}
	if err := writeEntry(zw, "manifest.json", zip.Deflate, bytes.NewReader(mf)); err != nil {
		return err
	}
	if err := writeEntry(zw, "doc.json", zip.Deflate, bytes.NewReader(d.Doc)); err != nil {
		return err
	}

	rw, err := zw.CreateHeader(&zip.FileHeader{Name: "rows.ndjson", Method: zip.Deflate})
	if err != nil {
		return err
	}
	if err := writeRows(rw, db, d.ID); err != nil {
		return err
	}

	for _, a := range d.Assets {
		rc, _, _, err := src.Open(a.SHA256)
		if err != nil {
			return fmt.Errorf("open asset %s: %w", a.SHA256, err)
		}
		err = writeEntry(zw, "assets/"+a.SHA256+"."+a.Ext, zip.Store, rc)
		rc.Close()
		if err != nil {
			return err
		}
	}
	return zw.Close()
}

func writeEntry(zw *zip.Writer, name string, method uint16, r io.Reader) error {
	ew, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: method})
	if err != nil {
		return err
	}
	if _, err := io.Copy(ew, r); err != nil {
		return fmt.Errorf("write %s: %w", name, err)
	}
	return nil
}

type dbRow struct {
	ID        string `db:"id"`
	Order     string `db:"order"`
	ParentRow string `db:"parentRow"`
	Data      string `db:"data"`
	Created   string `db:"created"`
	Updated   string `db:"updated"`
}

// writeRows writes the live rows in order, one JSON object per line.
func writeRows(w io.Writer, db dbx.Builder, base string) error {
	bw := bufio.NewWriterSize(w, 64<<10)
	enc := json.NewEncoder(bw)
	lastOrder, lastID := "", ""
	for {
		var rows []dbRow
		err := db.NewQuery("SELECT id, `order`, parentRow, COALESCE(data, '') AS data, created, updated FROM base_rows WHERE base = {:b} AND deleted = '' AND (`order`, id) > ({:o}, {:i}) ORDER BY `order`, id LIMIT 1000").
			Bind(dbx.Params{"b": base, "o": lastOrder, "i": lastID}).All(&rows)
		if err != nil {
			return fmt.Errorf("read rows of %s: %w", base, err)
		}
		for _, d := range rows {
			data := map[string]json.RawMessage{}
			if d.Data != "" && d.Data != "null" {
				_ = json.Unmarshal([]byte(d.Data), &data)
			}
			if err := enc.Encode(Row{ID: d.ID, Order: d.Order, ParentRow: d.ParentRow, Data: data, Created: d.Created, Updated: d.Updated}); err != nil {
				return err
			}
			lastOrder, lastID = d.Order, d.ID
		}
		if len(rows) < 1000 {
			return bw.Flush()
		}
	}
}
