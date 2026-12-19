// @file names_test.go
// @description Tests the unique-name index: names are unique per folder ignoring case, among live items only.
package migrations_test

import (
	"testing"
	"time"

	"drift/internal/testutil"
)

func TestUniqueNames(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	other := testutil.CreateWorkspace(t, app, user, "Other")

	folderA := testutil.CreateItem(t, app, ws, "", "A", "folder")
	folderB := testutil.CreateItem(t, app, ws, "", "B", "folder")
	testutil.CreateItem(t, app, ws, folderA.Id, "Report.pdf", "file")
	testutil.CreateItem(t, app, ws, "", "root.txt", "file")

	t.Run("same name with different case in one folder is rejected", func(t *testing.T) {
		for _, name := range []string{"Report.pdf", "report.PDF", "REPORT.pdf"} {
			if _, err := testutil.TryCreateItem(app, ws, folderA.Id, name, "file"); err == nil {
				t.Errorf("%q was accepted next to Report.pdf", name)
			}
		}
	})
	t.Run("two root items with the same name are rejected", func(t *testing.T) {
		// parent = '' must take part in uniqueness: this is why parent is text, not a nullable relation.
		if _, err := testutil.TryCreateItem(app, ws, "", "Root.txt", "file"); err == nil {
			t.Fatal("duplicate root name accepted")
		}
	})
	t.Run("same name in a different folder is allowed", func(t *testing.T) {
		if _, err := testutil.TryCreateItem(app, ws, folderB.Id, "Report.pdf", "file"); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("same name in a different workspace is allowed", func(t *testing.T) {
		if _, err := testutil.TryCreateItem(app, other, "", "root.txt", "file"); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("a soft-deleted item releases its name", func(t *testing.T) {
		old := testutil.CreateItem(t, app, ws, folderB.Id, "draft.md", "file")
		old.Set("deleted", time.Now().UTC().Format(time.RFC3339))
		if err := app.Save(old); err != nil {
			t.Fatal(err)
		}
		if _, err := testutil.TryCreateItem(app, ws, folderB.Id, "Draft.md", "file"); err != nil {
			t.Fatalf("name should be free after the soft delete: %v", err)
		}
		// Restoring the old one now conflicts with the new one.
		old.Set("deleted", "")
		if err := app.Save(old); err == nil {
			t.Fatal("restoring over a live item with the same name must fail")
		}
	})
	t.Run("renaming onto an existing name is rejected", func(t *testing.T) {
		item := testutil.CreateItem(t, app, ws, folderA.Id, "other.pdf", "file")
		item.Set("name", "REPORT.PDF")
		if err := app.Save(item); err == nil {
			t.Fatal("rename onto an existing name accepted")
		}
	})
}
