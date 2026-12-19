// @file snapshot.go
// @description Page snapshots: canonical JSON of an item's doc, its hash, gzip, and the transaction that stores a doc_versions row with its blob and asset references.
// Used by: triggers.go (jobs), internal/versions (named snapshots, restore points), thin.go (deletion).
//
// A snapshot is the whole `doc`, not a patch: it is restorable on its own. The bytes are gzip level 6 of the canonical
// JSON (keys sorted), stored through blobs.Store so identical documents share one blob, even across items. The assets
// a doc mentions are not copied; doc_version_assets keeps them alive (and readable) for as long as the snapshot lives.
package doclog

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/assets"
	"drift/internal/blobs"
	"drift/internal/preview"
	"drift/internal/types"
)

// Snapshot kinds, the values of doc_versions.kind.
const (
	KindAuto         = "auto"
	KindNamed        = "named"
	KindLeave        = "leave"
	KindRestorePoint = "restore-point"
)

// Mime is the internal type of snapshot blobs; the blob routes never serve it as a download.
const Mime = "application/vnd.drift.docversion+gzip"

// MaxLabel is the longest label a snapshot may carry (the field's own limit, like file versions).
const MaxLabel = 200

// bigDoc is the size above which automatic snapshots are rate limited to one per bigDocEvery.
const (
	bigDoc      = 5 << 20
	bigDocEvery = 15 * time.Minute
)

// dbLayout is how PocketBase stores dates; it sorts as text.
const dbLayout = "2006-01-02 15:04:05.000Z"

func stamp(t time.Time) string { return t.UTC().Format(dbLayout) }

func parseStamp(s string) time.Time {
	t, err := time.Parse(dbLayout, s)
	if err != nil {
		return time.Time{}
	}
	return t
}

// Canonical returns the document as compact JSON with sorted keys. An empty or null document is "{}".
func Canonical(doc string) ([]byte, error) {
	if s := strings.TrimSpace(doc); s == "" || s == "null" {
		return []byte("{}"), nil
	}
	dec := json.NewDecoder(strings.NewReader(doc))
	dec.UseNumber() // keep numbers as written: a float round trip would change the hash
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, fmt.Errorf("canonical json: %w", err)
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, fmt.Errorf("canonical json: %w", err)
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), nil
}

// Hash is the SHA-256 (hex) of the canonical document.
func Hash(canonical []byte) string {
	sum := sha256.Sum256(canonical)
	return hex.EncodeToString(sum[:])
}

// Gzip compresses with level 6.
func Gzip(b []byte) ([]byte, error) {
	var buf bytes.Buffer
	w, err := gzip.NewWriterLevel(&buf, 6)
	if err != nil {
		return nil, err
	}
	if _, err := w.Write(b); err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Gunzip reverses Gzip.
func Gunzip(b []byte) ([]byte, error) {
	r, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	defer r.Close()
	return io.ReadAll(r)
}

// Stats counts the top-level blocks of a doc (the live elements of a whiteboard) and the characters of its plain text, for the version list.
func Stats(doc string) (blocks, textLen int) {
	if IsBoard(doc) {
		return boardStats(doc) // a whiteboard: the live elements
	}
	var top map[string]json.RawMessage
	if json.Unmarshal([]byte(doc), &top) == nil {
		blocks = len(top)
	}
	return blocks, utf8.RuneCountInString(preview.ExtractBodyText(doc))
}

// Item is what the snapshot code needs to know about the item.
type Item struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Type      string `db:"type"`
	Doc       string `db:"doc"`
	Deleted   string `db:"deleted"`
	CreatedBy string `db:"createdBy"`
	UpdatedBy string `db:"updatedBy"`
}

// LoadItem reads the item's row; ok is false when it is gone, in the trash, or of a type without history.
func LoadItem(db dbx.Builder, id string) (it Item, ok bool, err error) {
	err = db.NewQuery(`SELECT id, workspace, type, COALESCE(doc, '') AS doc, deleted, COALESCE(createdBy, '') AS createdBy,
		COALESCE(updatedBy, '') AS updatedBy FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": id}).One(&it)
	if errors.Is(err, sql.ErrNoRows) {
		return it, false, nil
	}
	if err != nil {
		return it, false, fmt.Errorf("load item %s: %w", id, err)
	}
	def, known := types.ByType(it.Type)
	return it, known && def.Versioned && it.Deleted == "", nil
}

// TakeOpts describes one snapshot.
type TakeOpts struct {
	Kind      string
	Label     string
	CreatedBy string
	Editors   []string
	// Force adds the row even when the document equals the latest snapshot (named versions).
	Force bool
	// Doc replaces the stored document (the baseline of a page that existed before history).
	Doc *string
	// At is the creation time; zero means now.
	At time.Time
}

// Taken is a stored snapshot.
type Taken struct {
	ID      string
	Created time.Time
	Hash    string
	Kind    string
	Size    int64
	Blob    string
}

// latest is the newest snapshot of an item.
type latest struct {
	ID      string `db:"id"`
	Hash    string `db:"hash"`
	Created string `db:"created"`
}

func latestOf(db dbx.Builder, item string) (*latest, error) {
	var l latest
	err := db.NewQuery(`SELECT id, hash, created FROM doc_versions WHERE item = {:item} ORDER BY created DESC, rowid DESC LIMIT 1`).
		Bind(dbx.Params{"item": item}).One(&l)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &l, err
}

// Take stores a snapshot of the item's committed document. It returns nil when nothing was stored: the document equals
// the latest snapshot (unless Force), the item has no history, or a very large document was snapshotted recently.
func (t *Tracker) Take(ctx context.Context, itemID string, o TakeOpts) (*Taken, error) {
	it, ok, err := LoadItem(t.app.DB(), itemID)
	if err != nil || !ok {
		return nil, err
	}
	doc := it.Doc
	if o.Doc != nil {
		doc = *o.Doc
	}
	canon, err := Canonical(doc)
	if err != nil {
		return nil, err
	}
	hash := Hash(canon)
	at := o.At
	if at.IsZero() {
		at = t.Now()
	}

	last, err := latestOf(t.app.DB(), itemID)
	if err != nil {
		return nil, fmt.Errorf("latest snapshot of %s: %w", itemID, err)
	}
	if last != nil && last.Hash == hash && !o.Force {
		return nil, nil
	}
	if last != nil && len(canon) > bigDoc && o.Kind == KindAuto && !o.Force && at.Sub(parseStamp(last.Created)) < bigDocEvery {
		return nil, nil
	}

	gz, err := Gzip(canon)
	if err != nil {
		return nil, fmt.Errorf("compress snapshot: %w", err)
	}
	blob, err := t.store.Ingest(ctx, it.Workspace, bytes.NewReader(gz), Mime)
	if err != nil {
		return nil, fmt.Errorf("store snapshot of %s: %w", itemID, err)
	}
	blocks, textLen := Stats(string(canon))
	editors, _ := json.Marshal(append([]string{}, o.Editors...))
	res := &Taken{ID: core.GenerateDefaultRandomId(), Created: at, Hash: hash, Kind: o.Kind, Size: int64(len(canon)), Blob: blob.ID}

	err = t.app.RunInTransaction(func(tx core.App) error {
		_, err := tx.DB().NewQuery(`INSERT INTO doc_versions (id, created, item, blob, hash, size, kind, label, createdBy, editors, blocks, textLen)
			VALUES ({:id}, {:created}, {:item}, {:blob}, {:hash}, {:size}, {:kind}, {:label}, {:by}, {:editors}, {:blocks}, {:textLen})`).
			Bind(dbx.Params{"id": res.ID, "created": stamp(at), "item": itemID, "blob": blob.ID, "hash": hash, "size": res.Size,
				"kind": o.Kind, "label": o.Label, "by": o.CreatedBy, "editors": string(editors), "blocks": blocks, "textLen": textLen}).Execute()
		if err != nil {
			return err
		}
		if err := blobs.AdjustRef(tx, blob.ID, +1, at); err != nil {
			return err
		}
		for _, sha := range assets.References(string(canon)) {
			assetBlob, err := blobs.EnsureRow(tx, it.Workspace, sha, at)
			if err != nil {
				return err
			}
			if _, err := tx.DB().NewQuery(`INSERT INTO doc_version_assets (id, version, blob) VALUES ({:id}, {:v}, {:b})`).
				Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "v": res.ID, "b": assetBlob}).Execute(); err != nil {
				return err
			}
			if err := blobs.AdjustRef(tx, assetBlob, +1, at); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("record snapshot of %s: %w", itemID, err)
	}
	return res, nil
}

// OpenDoc returns the document of a snapshot of the item (gunzipped canonical JSON). ok is false for an unknown or
// thinned id.
func (t *Tracker) OpenDoc(versionID, itemID string) (doc []byte, ok bool, err error) {
	var sha string
	err = t.app.DB().NewQuery(`SELECT b.sha256 FROM doc_versions v JOIN blobs b ON b.id = v.blob WHERE v.id = {:v} AND v.item = {:i}`).
		Bind(dbx.Params{"v": versionID, "i": itemID}).Row(&sha)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	rc, _, _, err := t.store.Open(sha)
	if err != nil {
		return nil, false, err
	}
	defer rc.Close()
	gz, err := io.ReadAll(rc)
	if err != nil {
		return nil, false, err
	}
	doc, err = Gunzip(gz)
	return doc, err == nil, err
}

// Delete removes snapshots of one item (their asset rows first) and releases the blob references. The bytes go when
// garbage collection finds the blobs unreferenced after the grace period.
func Delete(tx core.App, ids []string, now time.Time) error {
	const chunk = 400
	for start := 0; start < len(ids); start += chunk {
		part := ids[start:min(start+chunk, len(ids))]
		in, params := inList(part)
		var refs []struct {
			Blob string `db:"blob"`
			N    int64  `db:"n"`
		}
		if err := tx.DB().NewQuery(`SELECT blob, COUNT(*) AS n FROM (
				SELECT blob FROM doc_versions WHERE id IN (` + in + `)
				UNION ALL SELECT blob FROM doc_version_assets WHERE version IN (` + in + `)) GROUP BY blob`).Bind(params).All(&refs); err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery(`DELETE FROM doc_version_assets WHERE version IN (` + in + `)`).Bind(params).Execute(); err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery(`DELETE FROM doc_versions WHERE id IN (` + in + `)`).Bind(params).Execute(); err != nil {
			return err
		}
		for _, r := range refs {
			if err := blobs.AdjustRef(tx, r.Blob, -r.N, now); err != nil {
				return err
			}
		}
	}
	return nil
}

func inList(ids []string) (string, dbx.Params) {
	params := dbx.Params{}
	parts := make([]string, len(ids))
	for i, id := range ids {
		k := fmt.Sprintf("i%d", i)
		parts[i] = "{:" + k + "}"
		params[k] = id
	}
	return strings.Join(parts, ","), params
}
