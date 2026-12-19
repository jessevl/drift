// @file 018_doc_versions.go
// @description Migration 018: page history. Adds `doc_versions` (one gzip snapshot of an item's `doc` per row, stored as a blob), `doc_version_assets` (the asset blobs a snapshot mentions) and the `edited` activity action.
// Used by: internal/doclog (snapshots, thinning), internal/versions (page history endpoints), internal/blobs (GC and read access). Idempotent; there is no down migration.
//
// Both tables are server-only (no access rules): clients reach history through the versions endpoints, so a `doc`
// never rides in a listing or a realtime payload. `doc_versions` is generic by item so whiteboards can use it later.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunDocVersions, nil)
}

// RunDocVersions applies migration 018; it is idempotent (the test runs it twice).
func RunDocVersions(app core.App) error {
	if err := addActivityActions(app, "edited"); err != nil {
		return err
	}
	if _, err := app.FindCollectionByNameOrId("doc_versions"); err == nil {
		return nil
	}
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	blobs, err := app.FindCollectionByNameOrId("blobs")
	if err != nil {
		return err
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}

	v := core.NewBaseCollection("doc_versions")
	v.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "blob", CollectionId: blobs.Id, Required: true, MaxSelect: 1},
		&core.TextField{Name: "hash", Required: true, Max: 64},
		&core.NumberField{Name: "size", OnlyInt: true},
		&core.SelectField{Name: "kind", Required: true, MaxSelect: 1, Values: []string{"auto", "named", "leave", "restore-point"}},
		&core.TextField{Name: "label", Max: 200},
		&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
		&core.JSONField{Name: "editors", MaxSize: 64 * 1024},
		&core.NumberField{Name: "blocks", OnlyInt: true},
		&core.NumberField{Name: "textLen", OnlyInt: true},
	)
	v.AddIndex("idx_doc_versions_item", false, "item, created", "")
	v.AddIndex("idx_doc_versions_blob", false, "blob", "")
	if err := app.Save(v); err != nil {
		return err
	}

	a := core.NewBaseCollection("doc_version_assets")
	a.Fields.Add(
		&core.RelationField{Name: "version", CollectionId: v.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "blob", CollectionId: blobs.Id, Required: true, MaxSelect: 1},
	)
	a.AddIndex("idx_doc_version_assets_unique", true, "version, blob", "")
	a.AddIndex("idx_doc_version_assets_blob", false, "blob", "")
	return app.Save(a)
}
