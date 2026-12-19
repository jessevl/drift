// @file versions.go
// @description File versions: list, restore (a new version from an old blob), and label ("keep forever").
// Used by: internal/server (RegisterRoutes). Contracts are documented in docs/api/versions.md.
//
// Versions are immutable rows of file_versions that point at a blob. Restoring never rewrites history: it adds a
// version that references the old blob again, so no bytes are copied and the quota does not change.
package versions

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/officelock"
	"drift/internal/types"
)

// MaxLabel is the longest label a version may carry (the field's own limit).
const MaxLabel = 200

// Version is one entry of a file's history, newest first.
type Version struct {
	ID            string `db:"id" json:"id"`
	Created       string `db:"created" json:"created"`
	Size          int64  `db:"size" json:"size"`
	Mime          string `db:"mime" json:"mime"`
	Label         string `db:"label" json:"label"`
	CreatedBy     string `db:"createdBy" json:"createdBy"`
	CreatedByName string `db:"createdByName" json:"createdByName"`
	SHA           string `db:"sha" json:"sha"`
	Current       bool   `db:"current" json:"current"`
	// Edited marks a version saved by the photo editor (its meta carries the recipe and the base version).
	Edited bool `db:"edited" json:"edited"`
}

// fileRow is what the handlers need to know about the file.
type fileRow struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Type      string `db:"type"`
	Deleted   string `db:"deleted"`
}

// loadLive reads a live (not trashed) item of any type.
func loadLive(db dbx.Builder, id string) (*fileRow, error) {
	var f fileRow
	err := db.NewQuery("SELECT id, workspace, parent, type, deleted FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&f)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, router.NewNotFoundError("Item not found", nil)
	}
	if err != nil {
		return nil, fmt.Errorf("load item %s: %w", id, err)
	}
	if f.Deleted != "" {
		return nil, router.NewNotFoundError("Item not found", nil)
	}
	return &f, nil
}

func loadFile(db dbx.Builder, id string) (*fileRow, error) {
	f, err := loadLive(db, id)
	if err != nil {
		return nil, err
	}
	if f.Type != types.TypeFile {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	return f, nil
}

// List returns the versions of a file, newest first. Rows created in the same millisecond keep insertion order.
func List(db dbx.Builder, file string) ([]Version, error) {
	out := []Version{}
	err := db.NewQuery(`SELECT v.id, v.created, v.size, COALESCE(v.mime, '') AS mime, COALESCE(v.label, '') AS label,
			COALESCE(v.createdBy, '') AS createdBy, COALESCE(u.name, '') AS createdByName, COALESCE(b.sha256, '') AS sha,
			(v.id = i.currentVersion) AS current, (COALESCE(v.editBase, '') != '') AS edited
		FROM file_versions v
		JOIN items i ON i.id = v.item
		LEFT JOIN blobs b ON b.id = v.blob
		LEFT JOIN users u ON u.id = v.createdBy
		WHERE v.item = {:id}
		ORDER BY v.created DESC, v.rowid DESC`).Bind(dbx.Params{"id": file}).All(&out)
	if err != nil {
		return nil, fmt.Errorf("list versions of %s: %w", file, err)
	}
	return out, nil
}

// Restore makes an old version the current content again by adding a new version that points at the same blob (and,
// for a photo edit, the same recipe and original).
// It returns the new version's id.
func Restore(app core.App, fileID, versionID, actor string) (string, error) {
	var newID string
	err := app.RunInTransaction(func(tx core.App) error {
		f, err := loadFile(tx.DB(), fileID)
		if err != nil {
			return err
		}
		if holder, locked, err := officelock.LockedBy(tx.DB(), f.ID, time.Now()); err != nil {
			return err
		} else if locked {
			return router.NewApiError(http.StatusConflict, officelock.Message(holder), nil)
		}
		var old struct {
			Blob    string `db:"blob"`
			Mime    string `db:"mime"`
			Current bool   `db:"current"`
		}
		err = tx.DB().NewQuery(`SELECT v.blob, COALESCE(v.mime, '') AS mime, (v.id = i.currentVersion) AS current
			FROM file_versions v JOIN items i ON i.id = v.item WHERE v.id = {:v} AND v.item = {:i}`).
			Bind(dbx.Params{"v": versionID, "i": f.ID}).One(&old)
		if errors.Is(err, sql.ErrNoRows) {
			return router.NewNotFoundError("Version not found", nil)
		}
		if err != nil {
			return err
		}
		if old.Current {
			return router.NewBadRequestError("This is already the current version", nil)
		}
		var blob blobs.Blob
		if err := tx.DB().NewQuery("SELECT id, workspace, sha256, size, mime, storageKey, refCount FROM blobs WHERE id = {:id}").
			Bind(dbx.Params{"id": old.Blob}).One(&blob); err != nil {
			return fmt.Errorf("load blob of version %s: %w", versionID, err)
		}
		if err := items.AddVersion(tx, f.ID, actor, &blob, old.Mime); err != nil {
			return err
		}
		if err := tx.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:id}").Bind(dbx.Params{"id": f.ID}).Row(&newID); err != nil {
			return fmt.Errorf("read the restored version of %s: %w", f.ID, err)
		}
		// A photo edit keeps its recipe and its original: the editor reopens the restored version with its sliders, and
		// retention keeps the original it names.
		if _, err := tx.DB().NewQuery(`UPDATE file_versions SET
				meta = (SELECT meta FROM file_versions WHERE id = {:old}),
				editBase = (SELECT editBase FROM file_versions WHERE id = {:old})
			WHERE id = {:new}`).Bind(dbx.Params{"old": versionID, "new": newID}).Execute(); err != nil {
			return fmt.Errorf("carry the edit of version %s to %s: %w", versionID, newID, err)
		}
		return nil
	})
	return newID, err
}

// SetLabel names a version; a labelled version is kept forever. An empty label clears it.
func SetLabel(app core.App, fileID, versionID, label string) error {
	label = strings.TrimSpace(label)
	if len([]rune(label)) > MaxLabel {
		return router.NewBadRequestError(fmt.Sprintf("A label is at most %d characters", MaxLabel), nil)
	}
	if _, err := loadFile(app.DB(), fileID); err != nil {
		return err
	}
	res, err := app.DB().NewQuery("UPDATE file_versions SET label = {:l} WHERE id = {:v} AND item = {:i}").
		Bind(dbx.Params{"l": label, "v": versionID, "i": fileID}).Execute()
	if err != nil {
		return fmt.Errorf("label version %s: %w", versionID, err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return router.NewNotFoundError("Version not found", nil)
	}
	return nil
}
