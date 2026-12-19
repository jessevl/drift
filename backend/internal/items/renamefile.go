// @file renamefile.go
// @description RenameFile: gives a live file a new name inside a transaction, with the " (2)" suffix when the name is taken.
// Used by: internal/imageedit (an edited HEIC, AVIF or raw is stored as JPEG and takes a .jpg name; Revert renames it back).
//
// The ordinary rename goes through the record update hook; this path is a server-side consequence of a new version,
// so it writes the row directly like setName does and moves `updated` so other devices' delta syncs see the new name.
// nameKey follows by its trigger (migration 035e) and is also written here so the row is right within the transaction.
package items

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/namekey"
	t "drift/internal/types"
)

// RenameFile renames the file to name, or to the next free "name (n)" in its folder, and returns the name it got.
// The current name (compared exactly) is kept as it is.
func RenameFile(tx core.App, id, name string) (string, error) {
	r, err := loadRow(tx.DB(), id)
	if err != nil {
		return "", err
	}
	if !r.live() || r.Type != t.TypeFile {
		return "", errInvalid("Only files can be renamed here")
	}
	if name == r.Name {
		return name, nil
	}
	normalized, err := t.NormalizeName(t.TypeFile, name)
	if err != nil {
		return "", errInvalid("Invalid file name %q: %v", name, err)
	}
	final, err := newNamePicker(tx, r.Workspace, r.Parent).pick(r.Type, false, normalized, ConflictSuffix, r.ID)
	if err != nil {
		return "", err
	}
	if _, err := tx.DB().NewQuery(`UPDATE items SET name = {:name}, nameKey = ` + namekey.SQLFunc + `({:name}), updated = {:now} WHERE id = {:id}`).
		Bind(dbx.Params{"name": final, "now": dbTime(now()), "id": r.ID}).Execute(); err != nil {
		return "", fmt.Errorf("rename %s: %w", r.ID, err)
	}
	return final, nil
}
