// @file guard_index_test.go
// @description The index folder inside the storage must not make the storage guard think a lost disk is a library.
package filesguard

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"drift/internal/blobs"
	"drift/internal/index"
	"drift/internal/testutil"
)

func TestIndexFolderIsNoStoredFile(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	if err := Check(app); err != nil {
		t.Fatalf("first start: %v", err)
	}
	if _, err := blobs.NewStore(app).Ingest(context.Background(), ws.Id, strings.NewReader("hello"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	if _, err := index.Write(context.Background(), app, index.Options{}); err != nil {
		t.Fatalf("write index: %v", err)
	}
	if err := Check(app); err != nil {
		t.Fatalf("a start with the index folder present: %v", err)
	}

	// The files disk is replaced by an empty one that only received an index: still a lost disk.
	storage := filepath.Join(app.DataDir(), "storage")
	if err := os.RemoveAll(filepath.Join(storage, "blobs")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(storage, MarkerName)); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(storage, "index")); err != nil {
		t.Fatalf("the index folder should be there: %v", err)
	}
	if err := Check(app); err == nil || !strings.Contains(err.Error(), "missing") {
		t.Fatalf("an empty disk holding only an index must still stop the start: %v", err)
	}
}
