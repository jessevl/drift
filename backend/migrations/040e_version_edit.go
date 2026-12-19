// @file 040e_version_edit.go
// @description Migration 040e: `file_versions.meta` (the photo editor's recipe as `{"edit": {"v", "recipe", "base"}}`) and `file_versions.editBase` (the version an edit was made from), with a partial index on editBase.
// Used by: the migration runner, internal/imageedit (writes both), internal/versions (retention keeps a base while an edit refers to it). Idempotent; there is no down migration.
//
// editBase duplicates meta.edit.base as a plain column so that retention can ask "does any version refer to this
// one?" with an index seek instead of reading JSON. It is empty for every version that is not an edit, which is why the
// index is partial, and the queries that use it repeat its condition (editBase is not empty) verbatim.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunVersionEdit, nil)
}

// versionMetaMax is the largest meta a version may carry, in bytes; a recipe is a few kilobytes.
const versionMetaMax = 256 * 1024

// RunVersionEdit applies migration 040e; it is idempotent (the test runs it twice).
func RunVersionEdit(app core.App) error {
	c, err := app.FindCollectionByNameOrId("file_versions")
	if err != nil {
		return err
	}
	changed := false
	if c.Fields.GetByName("meta") == nil {
		c.Fields.Add(&core.JSONField{Name: "meta", MaxSize: versionMetaMax})
		changed = true
	}
	if c.Fields.GetByName("editBase") == nil {
		c.Fields.Add(&core.TextField{Name: "editBase", Max: 15})
		changed = true
	}
	if c.GetIndex("idx_file_versions_edit_base") == "" {
		c.AddIndex("idx_file_versions_edit_base", false, "editBase", "editBase != ''")
		changed = true
	}
	if !changed {
		return nil
	}
	if err := app.Save(c); err != nil {
		return fmt.Errorf("add file_versions.meta and editBase: %w", err)
	}
	return nil
}
