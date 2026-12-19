// @file office_server_removed_test.go
// @description Migration 068: on a database in the state before it (the editor's tables under their WOPI names, a document server's lock and a built-in editor's lock, a workspace that chose the server), running it twice renames the tables and indexes, keeps the built-in lock and presence, drops the server's lock and removes the editor choice while keeping the other settings.
package migrations_test

import (
	"encoding/json"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestOfficeServerRemovedMigration(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	plain := testutil.CreateWorkspace(t, app, user, "Plain")
	a := testutil.CreateItem(t, app, ws, "", "a.docx", "file")
	b := testutil.CreateItem(t, app, ws, "", "b.odt", "file")
	exec := func(q string, p dbx.Params) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	count := func(q string) int {
		t.Helper()
		var n int
		if err := app.DB().NewQuery(q).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// The state before: the tables under their old names (as migration 026 made them).
	for _, r := range [][4]string{{"office_locks", "wopi_locks", "idx_office_locks_item", "idx_wopi_locks_item"}, {"office_sessions", "wopi_sessions", "idx_office_sessions_item_user", "idx_wopi_sessions_item_user"}} {
		c, err := app.FindCollectionByNameOrId(r[0])
		if err != nil {
			t.Fatal(err)
		}
		cols := "item"
		if r[0] == "office_sessions" {
			cols = "item, user"
		}
		c.Name = r[1]
		c.RemoveIndex(r[2])
		c.AddIndex(r[3], true, cols, "")
		if err := app.Save(c); err != nil {
			t.Fatal(err)
		}
	}
	future := "2999-01-01 00:00:00.000Z"
	exec(`INSERT INTO wopi_locks (id, created, item, lock, owner, expires, sessionVersion, sessionStart) VALUES
		('l1', '', {:a}, 'builtin:abc', {:u}, {:f}, '', ''), ('l2', '', {:b}, 'onlyoffice-session-lock', {:u}, {:f}, '', '')`,
		dbx.Params{"a": a.Id, "b": b.Id, "u": user.Id, "f": future})
	exec("INSERT INTO wopi_sessions (id, item, user, ping) VALUES ('s1', {:a}, {:u}, {:f})", dbx.Params{"a": a.Id, "u": user.Id, "f": future})
	exec(`UPDATE workspaces SET settings = '{"office":{"editor":"server"},"versions":{"keep":5}}' WHERE id = {:w}`, dbx.Params{"w": ws.Id})
	exec(`UPDATE workspaces SET settings = '{"versions":{"keep":3}}' WHERE id = {:w}`, dbx.Params{"w": plain.Id})

	for i := 0; i < 2; i++ {
		if err := migrations.RunOfficeServerRemoved(app); err != nil {
			t.Fatalf("run %d: %v", i+1, err)
		}
	}

	for _, gone := range []string{"wopi_locks", "wopi_sessions", "idx_wopi_locks_item", "idx_wopi_sessions_item_user"} {
		if count("SELECT COUNT(*) FROM sqlite_master WHERE name = '"+gone+"'") != 0 {
			t.Errorf("%s is still there", gone)
		}
	}
	for _, kept := range []string{"office_locks", "office_sessions", "idx_office_locks_item", "idx_office_sessions_item_user"} {
		if count("SELECT COUNT(*) FROM sqlite_master WHERE name = '"+kept+"'") != 1 {
			t.Errorf("%s is missing", kept)
		}
	}
	if count("SELECT COUNT(*) FROM office_locks WHERE lock = 'builtin:abc'") != 1 || count("SELECT COUNT(*) FROM office_locks") != 1 {
		t.Errorf("only the built-in editor's lock stays")
	}
	if count("SELECT COUNT(*) FROM office_sessions") != 1 {
		t.Errorf("presence rows stay")
	}
	settings := func(id string) map[string]any {
		t.Helper()
		var raw string
		if err := app.DB().NewQuery("SELECT settings FROM workspaces WHERE id = {:w}").Bind(dbx.Params{"w": id}).Row(&raw); err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		if err := json.Unmarshal([]byte(raw), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	if got := settings(ws.Id); got["office"] != nil || got["versions"] == nil {
		t.Errorf("the editor choice goes, the retention stays: %v", got)
	}
	if got := settings(plain.Id); got["versions"] == nil || len(got) != 1 {
		t.Errorf("a workspace without the choice is untouched: %v", got)
	}
}
