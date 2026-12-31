// @file dates.go
// @description Recognises a file that is in its folder already, and repairs the date of a photo that is sent again: a library uploaded without modified times sits on its upload day, and the original files still know better.
// Used by: service.go (a file that is already in the folder), tus.go (a big photo, refused before its bytes are sent), known.go.
package uploads

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/extract"
	"drift/internal/items"
	"drift/internal/mediawords"
	"drift/internal/realtime"
	"drift/internal/smart"
	"drift/internal/types"
)

// sameFile reports whether the existing item is a file with exactly the staged file's bytes.
func (s *Service) sameFile(existing *items.Found, staged *os.File, size int64) (bool, error) {
	if existing.Type != types.TypeFile || existing.Size != size {
		return false, nil // the size decides nearly always, without reading the file
	}
	var have string
	err := s.App.DB().NewQuery(`SELECT b.sha256 FROM items i
		JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).
		Bind(dbx.Params{"id": existing.ID}).Row(&have)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read the hash of %s: %w", existing.ID, err)
	}
	h := sha256.New()
	if _, err := io.Copy(h, io.NewSectionReader(staged, 0, size)); err != nil {
		return false, fmt.Errorf("hash the staged upload: %w", err)
	}
	return hex.EncodeToString(h.Sum(nil)) == have, nil
}

// samePhotoBySize reports whether the existing item is a photo or video of exactly this size. It stands in for
// sameFile where no byte is here to compare: a big photo with the same folder, name and size is the same photo, which
// cannot be said of other files (a database keeps its size when its contents change).
func (s *Service) samePhotoBySize(existing *items.Found, size int64) (bool, error) {
	if existing.Type != types.TypeFile || existing.Size != size {
		return false, nil
	}
	var n int
	err := s.App.DB().NewQuery("SELECT COUNT(*) FROM items WHERE id = {:id} AND (mime LIKE 'image/%' OR mime LIKE 'video/%')").
		Bind(dbx.Params{"id": existing.ID}).Row(&n)
	if err != nil {
		return false, fmt.Errorf("read the type of %s: %w", existing.ID, err)
	}
	return n > 0, nil
}

// adoptDate gives a photo or video whose date is only its upload time the date the file that was sent again brings
// (extract.StartDate). A photo with any other date, and a file that is not a photo, stays as it is; so does everything
// when the date is zero.
func (s *Service) adoptDate(workspace, parent, item string, date time.Time) error {
	if date.IsZero() {
		return nil
	}
	taken := date.UTC().Format("2006-01-02 15:04:05.000Z")
	// `updated` stays: learning a date is not an edit.
	res, err := s.App.DB().NewQuery(`UPDATE items SET takenAt = {:at}
		WHERE id = {:id} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND ` + extract.UndatedSQL).
		Bind(dbx.Params{"at": taken, "id": item}).Execute()
	if err != nil {
		return fmt.Errorf("store the date of %s: %w", item, err)
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err
	}
	var meta string
	if err := s.App.DB().NewQuery("SELECT COALESCE(meta, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": item}).Row(&meta); err != nil {
		return fmt.Errorf("read the metadata of %s: %w", item, err)
	}
	// The words a photo is found by name its month and year.
	if _, err := s.App.DB().NewQuery("UPDATE items SET docText = {:words} WHERE id = {:id}").
		Bind(dbx.Params{"words": mediawords.Words(meta, taken), "id": item}).Execute(); err != nil {
		return fmt.Errorf("store the words of %s: %w", item, err)
	}
	items.MediaChanged(workspace)
	smart.Touch(workspace)
	items.TouchListings(workspace, parent)
	realtime.NotifyFolders(s.App, workspace, parent)
	return nil
}
