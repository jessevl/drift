// @file guard_test.go
// @description Tests for the storage marker: first start, later starts, a swapped disk and a lost disk.
package filesguard

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"drift/internal/blobs"
	"drift/internal/testutil"
)

func TestCheck(t *testing.T) {
	app := testutil.NewApp(t)
	storage := filepath.Join(app.DataDir(), "storage")
	marker := filepath.Join(storage, MarkerName)

	if err := Check(app); err != nil {
		t.Fatalf("first start: %v", err)
	}
	first, err := os.ReadFile(marker)
	if err != nil || len(strings.TrimSpace(string(first))) == 0 {
		t.Fatalf("marker not written: %v", err)
	}
	if err := Check(app); err != nil {
		t.Fatalf("second start: %v", err)
	}

	// A marker of another instance stops the start.
	if err := os.WriteFile(marker, []byte("someone-else\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Check(app); err == nil || !strings.Contains(err.Error(), "another Drift") {
		t.Fatalf("other instance: %v", err)
	}
	if err := os.WriteFile(marker, first, 0o600); err != nil {
		t.Fatal(err)
	}

	// The database now lists a file.
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	if _, err := blobs.NewStore(app).Ingest(context.Background(), ws.Id, strings.NewReader("hello"), "text/plain"); err != nil {
		t.Fatalf("ingest: %v", err)
	}
	if err := Check(app); err != nil {
		t.Fatalf("marker present: %v", err)
	}

	// Lost disk: empty folder, no marker.
	if err := os.RemoveAll(storage); err != nil {
		t.Fatal(err)
	}
	if err := Check(app); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatalf("lost disk: %v", err)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("marker written on a lost disk")
	}

	// Install from before the marker: content but no marker is adopted.
	if err := os.MkdirAll(filepath.Join(storage, "blobs"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := Check(app); err != nil {
		t.Fatalf("adopt: %v", err)
	}
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("marker after adopt: %v", err)
	}
}
