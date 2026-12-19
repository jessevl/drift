// @file guard.go
// @description The app's half of Yard's storage guard: a marker file in the storage folder that names this
// instance, so a files disk that went missing or was swapped never gets a fresh, empty library written over it.
// Used by: server.Setup (on serve).
//
// Docker's create_host_path:false is the first guard. This is the second: if the database says files exist but the
// storage folder has no marker, or the marker names another instance, Drift refuses to start.
package filesguard

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MarkerName is the file in the storage folder that holds the instance id.
const MarkerName = ".drift-files"

// indexFolder is the folder internal/index writes its table of contents to.
const indexFolder = "index"

// instanceFile holds the instance id in pb_data (state), next to the database it belongs to.
const instanceFile = ".drift-instance"

// Check writes the marker on a first start and refuses a start that looks like a swapped or missing files disk.
// Installs that keep files on S3 have no local folder to guard, so Check does nothing for them.
func Check(app core.App) error {
	if app.Settings().S3.Enabled {
		return nil
	}
	dir := filepath.Join(app.DataDir(), "storage")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create storage folder %s: %w", dir, err)
	}
	id, err := instanceID(app.DataDir())
	if err != nil {
		return err
	}
	marker := filepath.Join(dir, MarkerName)
	have, err := os.ReadFile(marker)
	switch {
	case err == nil:
		if got := strings.TrimSpace(string(have)); got != id {
			return fmt.Errorf("the files folder %s belongs to another Drift (marker %q, this one is %q); it is probably the wrong disk, so Drift will not start", dir, got, id)
		}
		return nil
	case !errors.Is(err, os.ErrNotExist):
		return fmt.Errorf("read %s: %w", marker, err)
	}

	// No marker. The database decides whether that is a new library or a lost one.
	var files int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM blobs WHERE size > 0 LIMIT 1)").Row(&files); err != nil {
		return fmt.Errorf("count stored files: %w", err)
	}
	if files > 0 {
		empty, err := isEmpty(dir)
		if err != nil {
			return err
		}
		// An empty folder under a database full of files is the lost disk. A folder with content but no marker is an
		// install from before the marker existed: it adopts the folder.
		if empty {
			return fmt.Errorf("the database lists files but the files folder %s is empty and has no marker; the disk is probably missing, so Drift will not start", dir)
		}
	}
	if err := os.WriteFile(marker, []byte(id+"\n"), 0o600); err != nil {
		return fmt.Errorf("write %s: %w", marker, err)
	}
	return nil
}

func isEmpty(dir string) (bool, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false, fmt.Errorf("read %s: %w", dir, err)
	}
	for _, e := range entries {
		// The marker and the index folder (readable names of the files, written by Drift itself) are no stored files:
		// a swapped, empty disk that received an index must still look empty.
		if e.Name() != MarkerName && e.Name() != indexFolder {
			return false, nil
		}
	}
	return true, nil
}

// instanceID returns the stable id of this instance, creating it on first use.
func instanceID(dataDir string) (string, error) {
	path := filepath.Join(dataDir, instanceFile)
	b, err := os.ReadFile(path)
	if err == nil {
		if id := strings.TrimSpace(string(b)); id != "" {
			return id, nil
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("read %s: %w", path, err)
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("make instance id: %w", err)
	}
	id := hex.EncodeToString(raw)
	if err := os.WriteFile(path, []byte(id+"\n"), 0o600); err != nil {
		return "", fmt.Errorf("write %s: %w", path, err)
	}
	return id, nil
}
