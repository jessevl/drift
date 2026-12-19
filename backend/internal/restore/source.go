// @file source.go
// @description Opens a data folder for `drift tree` without touching it: the database is copied to a scratch folder and booted headless there, and stored files are read from the original storage folder.
// Used by: tree.go.
//
// Only migrations run on the copy (so an older backup works with a newer binary). No Drift hook, job or guard is
// registered, so nothing can write a marker, an index or a garbage-collection result into the source.
package restore

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"

	// Registers Drift's migrations, which run on the copy.
	_ "drift/migrations"
)

// databaseFiles are the files that make one SQLite database in WAL mode. The WAL and the shared-memory file hold
// the newest writes of a database that was copied while the server ran.
var databaseFiles = []string{"data.db", "data.db-wal", "data.db-shm"}

// source is a booted copy of the database with a reader for the original storage.
type source struct {
	db      dbx.Builder
	blobs   *localBlobs
	cleanup func()
}

// openSource copies the database of dataDir to a scratch folder (under TMPDIR) and boots it.
func openSource(dataDir string) (*source, error) {
	scratch, err := os.MkdirTemp("", "drift-tree-*")
	if err != nil {
		return nil, fmt.Errorf("create scratch folder: %w", err)
	}
	fail := func(err error) (*source, error) {
		os.RemoveAll(scratch)
		return nil, err
	}
	for _, name := range databaseFiles {
		if err := copyFile(filepath.Join(dataDir, name), filepath.Join(scratch, name)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return fail(fmt.Errorf("copy %s: %w", name, err))
		}
	}
	app := core.NewBaseApp(core.BaseAppConfig{DataDir: scratch})
	if err := app.Bootstrap(); err != nil {
		return fail(fmt.Errorf("open the database copy: %w", err))
	}
	if err := app.RunAllMigrations(); err != nil {
		app.ResetBootstrapState()
		return fail(fmt.Errorf("bring the database copy up to date: %w", err))
	}
	db := app.DB()
	return &source{
		db:    db,
		blobs: &localBlobs{db: db, storage: filepath.Join(dataDir, "storage")},
		cleanup: func() {
			app.ResetBootstrapState()
			os.RemoveAll(scratch)
		},
	}, nil
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// localBlobs reads blobs straight from the original storage folder. It is read-only: it opens files, nothing else.
type localBlobs struct {
	db      dbx.Builder
	storage string
}

func (b *localBlobs) path(sha string) string {
	return filepath.Join(b.storage, "blobs", sha[:2], sha)
}

// Open implements pkg.AssetSource.
func (b *localBlobs) Open(sha string) (io.ReadCloser, int64, string, error) {
	if !blobs.SHAPattern.MatchString(sha) {
		return nil, 0, "", fmt.Errorf("invalid hash %q", sha)
	}
	var row struct {
		Size int64  `db:"size"`
		Mime string `db:"mime"`
	}
	if err := b.db.NewQuery("SELECT size, mime FROM blobs WHERE sha256 = {:sha} LIMIT 1").Bind(dbx.Params{"sha": sha}).One(&row); err != nil {
		return nil, 0, "", fmt.Errorf("open %s: %w", sha, err)
	}
	f, err := os.Open(b.path(sha))
	if err != nil {
		return nil, 0, "", fmt.Errorf("open %s: %w", sha, err)
	}
	return f, row.Size, row.Mime, nil
}

// Has implements export.Blobs.
func (b *localBlobs) Has(sha string) (bool, error) {
	if !blobs.SHAPattern.MatchString(sha) {
		return false, nil
	}
	_, err := os.Stat(b.path(sha))
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}

// Serve implements export.Blobs; the walk never serves over HTTP.
func (b *localBlobs) Serve(*core.RequestEvent, string, string, string, bool) error {
	return errors.New("serving files is not available offline")
}
