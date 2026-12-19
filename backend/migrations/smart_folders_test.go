// @file smart_folders_test.go
// @description Migration 020: the smart type and system values, item_tags with its indexes and the backfill of existing tags, the rule indexes, also when the migration runs twice.
package migrations_test

import (
	"slices"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestSmartFoldersMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunSmartFolders(app); err != nil {
			t.Fatal(err)
		}
	}
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"type", "system"} {
		field, ok := items.Fields.GetByName(name).(*core.SelectField)
		if !ok || !slices.Contains(field.Values, "smart") {
			t.Errorf("items.%s does not accept smart", name)
		}
	}
	c, err := app.FindCollectionByNameOrId("item_tags")
	if err != nil {
		t.Fatal(err)
	}
	if c.ListRule != nil || c.ViewRule != nil || c.CreateRule != nil || c.UpdateRule != nil || c.DeleteRule != nil {
		t.Error("item_tags is server-only: it must have no API rules")
	}
	for _, name := range []string{"idx_item_tags_unique", "idx_item_tags_tag", "idx_items_updated", "idx_items_size_files", "idx_tasks_assignee", "idx_tasks_updated"} {
		var sql string
		if err := app.DB().NewQuery("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = {:n}").Bind(dbx.Params{"n": name}).Row(&sql); err != nil {
			t.Errorf("index %s: %v", name, err)
		}
	}
	var sql string
	_ = app.DB().NewQuery("SELECT sql FROM sqlite_master WHERE name = 'idx_item_tags_unique'").Row(&sql)
	if !strings.Contains(strings.ToUpper(sql), "UNIQUE") {
		t.Errorf("idx_item_tags_unique is not unique: %s", sql)
	}
}

func TestSmartFoldersMigrationBackfillsExistingTags(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "W")
	insert := func(id, tags string) {
		_, err := app.DB().NewQuery(`INSERT INTO items (id, workspace, type, name, parent, path, tags, deleted, deletedRoot)
			VALUES ({:id}, {:ws}, 'page', {:id}, '', '/', {:tags}, '', '')`).Bind(dbx.Params{"id": id, "ws": ws.Id, "tags": tags}).Execute()
		if err != nil {
			t.Fatal(err)
		}
	}
	insert("aaaaaaaaaaaaaaa", `["tax","2026","tax"]`)
	insert("bbbbbbbbbbbbbbb", `[]`)
	insert("ccccccccccccccc", `not json`)
	insert("ddddddddddddddd", `[1,"ok",""]`)

	// Rebuild the table as an upgrading database would find it: not there yet.
	c, err := app.FindCollectionByNameOrId("item_tags")
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Delete(c); err != nil {
		t.Fatal(err)
	}
	if err := migrations.RunSmartFolders(app); err != nil {
		t.Fatal(err)
	}
	var rows []struct {
		Item string `db:"item"`
		Tag  string `db:"tag"`
	}
	if err := app.DB().NewQuery("SELECT item, tag FROM item_tags ORDER BY item, tag").All(&rows); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, r := range rows {
		got = append(got, r.Item[:1]+":"+r.Tag)
	}
	if strings.Join(got, " ") != "a:2026 a:tax d:ok" {
		t.Errorf("backfilled %v", got)
	}
}
