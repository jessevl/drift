// @file renamefile_test.go
// @description RenameFile: a free name is taken as is, a taken one gets the " (2)" suffix, the current name changes nothing, and only live files are renamed.
package items

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

func TestRenameFile(t *testing.T) {
	w := newWorld(t)
	heic := w.addFile("", "IMG_1.HEIC", 10)
	w.addFile("", "IMG_2.jpg", 10)
	other := w.addFile("", "IMG_2.heic", 10)

	got, err := RenameFile(w.app, heic.Id, "IMG_1.jpg")
	if err != nil || got != "IMG_1.jpg" {
		t.Fatalf("free name: %q, %v", got, err)
	}
	var name, key string
	if err := w.app.DB().NewQuery("SELECT name, nameKey FROM items WHERE id = {:id}").Bind(dbx.Params{"id": heic.Id}).Row(&name, &key); err != nil {
		t.Fatal(err)
	}
	if name != "IMG_1.jpg" || key != "img_1.jpg" {
		t.Errorf("row reads %q / %q", name, key)
	}
	if got, err := RenameFile(w.app, other.Id, "img_2.JPG"); err != nil || got != "img_2 (2).JPG" {
		t.Errorf("taken name: %q, %v; want the suffix", got, err)
	}
	if got, err := RenameFile(w.app, heic.Id, "IMG_1.jpg"); err != nil || got != "IMG_1.jpg" {
		t.Errorf("same name: %q, %v", got, err)
	}
	folder := w.add("", "Folder", types.TypeFolder)
	if _, err := RenameFile(w.app, folder.Id, "Other"); err == nil {
		t.Error("a folder was renamed")
	}
}
