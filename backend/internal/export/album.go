// @file album.go
// @description The package form of an album: a manual album's document gains `entries`, its live photos in order as content hash and name (an album is a list, not a copy, so no bytes travel).
// Used by: document.go (BuildDocument).
package export

import (
	"encoding/json"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/albumdoc"
)

// albumDoc adds the photo list of a manual album to its stored document. Smart albums carry their rules and no list.
func albumDoc(db dbx.Builder, album string, stored json.RawMessage) (json.RawMessage, error) {
	doc, err := albumdoc.Parse(stored)
	if err != nil {
		return nil, fmt.Errorf("export album %s: %w", album, err)
	}
	if doc.Kind != albumdoc.KindManual {
		return stored, nil
	}
	var rows []struct {
		SHA  string `db:"sha"`
		Name string `db:"name"`
	}
	err = db.NewQuery(`SELECT b.sha256 AS sha, i.name AS name FROM album_items a
		JOIN items i ON i.id = a.item AND i.deleted = ''
		JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob
		WHERE a.album = {:album} ORDER BY a.` + "`order`" + `, a.item LIMIT {:max}`).
		Bind(dbx.Params{"album": album, "max": albumdoc.MaxEntries}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("export album %s: %w", album, err)
	}
	doc.Entries = make([]albumdoc.Entry, len(rows))
	for i, r := range rows {
		doc.Entries[i] = albumdoc.Entry{SHA256: r.SHA, Name: r.Name}
	}
	return json.Marshal(doc)
}
