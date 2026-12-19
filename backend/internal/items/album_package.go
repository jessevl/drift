// @file album_package.go
// @description Albums as packages: an uploaded `.dalbum` lists its photos by content hash and name; the entries are resolved to photos of the workspace with the same bytes and become `album_items`, and the stored document never keeps them.
// Used by: uploads.go (CreateNative, ReplaceNative).
//
// An album is a list, not a copy: entries whose bytes are not in the workspace are skipped (a package from another
// workspace only brings back what this one also holds).
package items

import (
	"encoding/json"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/albumdoc"
	t "drift/internal/types"
)

// splitAlbum separates the photo list from an album package's document.
func splitAlbum(itemType string, doc json.RawMessage) (json.RawMessage, []albumdoc.Entry, error) {
	if itemType != t.TypeAlbum || len(doc) == 0 {
		return doc, nil, nil
	}
	parsed, err := albumdoc.Parse(doc)
	if err != nil {
		return nil, nil, errInvalid("%v", err)
	}
	entries := parsed.Entries
	parsed.Entries = nil
	stored, err := json.Marshal(parsed)
	return stored, entries, err
}

// AlbumReport says how much of an uploaded album package this workspace could resolve: the photos it does not hold
// are skipped, and the person is told which.
type AlbumReport struct {
	// Total is the number of photos the package listed.
	Total int
	// Unresolved are the names of the entries that matched no photo of the workspace, in package order.
	Unresolved []string
}

// maxReportedNames bounds the names a warning spells out; the count always covers all of them.
const maxReportedNames = 5

// Warning is the sentence for the upload report, or "" when every entry resolved.
func (r AlbumReport) Warning() string {
	if len(r.Unresolved) == 0 {
		return ""
	}
	shown := r.Unresolved[:min(len(r.Unresolved), maxReportedNames)]
	text := fmt.Sprintf("%d of %d photos are not in this workspace and were left out: %s", len(r.Unresolved), r.Total, strings.Join(shown, ", "))
	if more := len(r.Unresolved) - len(shown); more > 0 {
		text += fmt.Sprintf(" and %d more", more)
	}
	return text
}

// insertAlbumEntries resolves entries to photos by hash and appends them in package order. It returns what it could
// not resolve.
func insertAlbumEntries(tx core.App, workspace, album, actor string, entries []albumdoc.Entry) (AlbumReport, error) {
	report := AlbumReport{Total: len(entries)}
	if len(entries) == 0 {
		return report, nil
	}
	byHash := map[string]string{} // sha256 -> photo id (the oldest photo with those bytes)
	hashes := make([]string, 0, len(entries))
	for _, e := range entries {
		hashes = append(hashes, strings.ToLower(e.SHA256))
	}
	for start := 0; start < len(hashes); start += 400 {
		in, params := inClause("b.sha256", hashes[start:min(start+400, len(hashes))])
		params["ws"] = workspace
		var rows []struct {
			ID  string `db:"id"`
			SHA string `db:"sha"`
		}
		err := tx.DB().NewQuery(`SELECT i.id AS id, b.sha256 AS sha FROM blobs b JOIN file_versions v ON v.blob = b.id
			JOIN items i ON i.id = v.item AND i.currentVersion = v.id
			WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = ''
				AND ` + in + ` ORDER BY i.created, i.id`).Bind(params).All(&rows)
		if err != nil {
			return report, fmt.Errorf("resolve album entries: %w", err)
		}
		for _, r := range rows {
			if _, ok := byHash[r.SHA]; !ok {
				byHash[r.SHA] = r.ID
			}
		}
	}
	stamp := dbTime(now())
	order := 0.0
	for _, e := range entries {
		id, ok := byHash[strings.ToLower(e.SHA256)]
		if !ok {
			report.Unresolved = append(report.Unresolved, e.Name)
			continue
		}
		order += 1024
		if _, err := tx.DB().NewQuery("INSERT INTO album_items (id, created, workspace, album, item, `order`, addedBy) VALUES ({:id}, {:c}, {:ws}, {:album}, {:item}, {:o}, {:u}) ON CONFLICT (album, item) DO NOTHING").
			Bind(dbx.Params{"id": newIDString(), "c": stamp, "ws": workspace, "album": album, "item": id, "o": order, "u": actor}).Execute(); err != nil {
			return report, err
		}
	}
	return report, nil
}
