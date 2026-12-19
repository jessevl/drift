// @file fixture.go
// @description A temporary Drift app with a small, realistic workspace (folders, uploaded files, a second version, a trashed file, native items) for the index and restore tests.
// Used by: tests of internal/index and internal/restore only.
package indextest

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

// Fixture is an app with one workspace.
type Fixture struct {
	T         testing.TB
	App       *tests.TestApp
	User      *core.Record
	Workspace *core.Record
	Uploads   *uploads.Service
	// IDs maps a path in the workspace ("Docs/Taxes", "Docs/readme.md") to the item's id.
	IDs map[string]string
}

// New returns an app with the item hooks, a user and an empty workspace called "Team".
func New(t testing.TB) *Fixture {
	t.Helper()
	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	return &Fixture{T: t, App: app, User: user, Workspace: ws, IDs: map[string]string{},
		Uploads: &uploads.Service{App: app, Store: blobs.NewStore(app)}}
}

// Folder creates a folder under the folder at parentPath ("" for the root) and returns its path.
func (f *Fixture) Folder(parentPath, name string) string {
	f.T.Helper()
	rec := testutil.CreateItem(f.T, f.App, f.Workspace, f.IDs[parentPath], name, "folder")
	p := join(parentPath, name)
	f.IDs[p] = rec.Id
	return p
}

// Native creates a page, task list or similar item (name carries its extension) and returns its path.
func (f *Fixture) Native(parentPath, name, itemType string) string {
	f.T.Helper()
	rec := testutil.CreateItem(f.T, f.App, f.Workspace, f.IDs[parentPath], name, itemType)
	p := join(parentPath, rec.GetString("name"))
	f.IDs[p] = rec.Id
	return p
}

// Upload stores a file the way the upload endpoint does; a name that exists gets a new version with conflict Replace.
func (f *Fixture) Upload(parentPath, name, content string, conflict uploads.Conflict) string {
	f.T.Helper()
	staged := filepath.Join(f.T.TempDir(), "staged")
	if err := os.WriteFile(staged, []byte(content), 0o644); err != nil {
		f.T.Fatal(err)
	}
	res, err := f.Uploads.Complete(context.Background(), uploads.Input{Workspace: f.Workspace.Id, Parent: f.IDs[parentPath], Name: name,
		Conflict: conflict, Actor: f.User.Id, Path: staged})
	if err != nil || res.Status == uploads.Failed {
		f.T.Fatalf("upload %s: %v %+v", name, err, res)
	}
	p := join(parentPath, res.Name)
	if res.Item != "" {
		f.IDs[p] = res.Item
	}
	return p
}

// Populate fills the workspace:
//
//	Docs/Taxes/2024.txt   Docs/readme.md (two versions)   Docs/dup.txt (same bytes as root.bin)
//	Docs/old.txt (in the trash)   Docs/Plan.dpage   Empty/ (no files)   root.bin   Tasks.dtasks
func (f *Fixture) Populate() {
	f.T.Helper()
	f.Folder("", "Docs")
	f.Folder("Docs", "Taxes")
	f.Folder("", "Empty")
	f.Upload("Docs/Taxes", "2024.txt", "tax 2024", uploads.Suffix)
	f.Upload("Docs", "readme.md", "one", uploads.Suffix)
	f.Upload("Docs", "readme.md", "two", uploads.Replace)
	f.Upload("", "root.bin", "shared bytes", uploads.Suffix)
	f.Upload("Docs", "dup.txt", "shared bytes", uploads.Suffix)
	f.Upload("Docs", "old.txt", "old", uploads.Suffix)
	f.Native("Docs", "Plan.dpage", "page")
	f.Native("", "Tasks.dtasks", "tasks")
	if _, err := items.SoftDelete(f.App, f.IDs["Docs/old.txt"]); err != nil {
		f.T.Fatal(err)
	}
}

func join(parent, name string) string {
	if parent == "" {
		return name
	}
	return parent + "/" + name
}
