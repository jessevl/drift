// @file conformance_test.go
// @description Runs the cases of shared/smart-conformance.json (a dataset, a clock, a time zone and documents with the ids they must match) through the Go engine. The TypeScript evaluator of the offline counts runs the same file, so the two cannot diverge.
package engine_test

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/smart"
	"drift/internal/smart/engine"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type confItem struct {
	ID, Type, Name, Parent, Path, Created, Updated, CreatedBy, UpdatedBy, Deleted string
	Tags                                                                          []string
	Hidden                                                                        bool
}

type confState struct {
	Item       string
	Starred    bool
	LastOpened string
}

type conformance struct {
	Now      string
	Timezone string
	User     string
	Dataset  struct {
		Items []confItem
		State []confState
	}
	Cases []struct {
		Name     string
		Doc      json.RawMessage
		Expected json.RawMessage
	}
}

func TestConformanceFixtures(t *testing.T) {
	raw, err := os.ReadFile("../../../../shared/smart-conformance.json")
	if err != nil {
		t.Fatal(err)
	}
	var c conformance
	if err := json.Unmarshal(raw, &c); err != nil {
		t.Fatal(err)
	}
	now, err := time.Parse(time.RFC3339, c.Now)
	if err != nil {
		t.Fatal(err)
	}

	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	u1 := testutil.CreateUser(t, app, "one@example.com")
	u1.Set("timezone", c.Timezone)
	if err := app.Save(u1); err != nil {
		t.Fatal(err)
	}
	u2 := testutil.CreateUser(t, app, "two@example.com")
	ws := testutil.CreateWorkspace(t, app, u1, "Team")
	who := map[string]string{"u1": u1.Id, "u2": u2.Id, "": ""}
	exec := func(q string, p dbx.Params) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	for _, it := range c.Dataset.Items {
		deletedRoot := ""
		if it.Deleted != "" {
			deletedRoot = it.ID
		}
		exec("INSERT INTO items (id, workspace, type, parent, name, path, tags, created, updated, createdBy, updatedBy, hidden, deleted, deletedRoot, `index`) "+
			"VALUES ({:id}, {:ws}, {:type}, {:parent}, {:name}, {:path}, {:tags}, {:created}, {:updated}, {:cb}, {:ub}, {:hidden}, {:deleted}, {:dr}, '')",
			dbx.Params{"id": it.ID, "ws": ws.Id, "type": it.Type, "parent": it.Parent, "name": it.Name, "path": it.Path, "tags": mustJSON(it.Tags), "created": it.Created,
				"updated": it.Updated, "cb": who[it.CreatedBy], "ub": who[it.UpdatedBy], "hidden": it.Hidden, "deleted": it.Deleted, "dr": deletedRoot})
		for _, tag := range it.Tags {
			exec("INSERT INTO item_tags (id, workspace, item, tag) VALUES ({:id}, {:ws}, {:item}, {:tag})",
				dbx.Params{"id": fmt.Sprintf("tag%s%s", it.ID, tag), "ws": ws.Id, "item": it.ID, "tag": tag})
		}
	}
	for _, st := range c.Dataset.State {
		exec("INSERT INTO user_item_state (id, user, item, starred, lastOpened) VALUES ({:id}, {:user}, {:item}, {:starred}, {:opened})",
			dbx.Params{"id": "st" + st.Item, "user": u1.Id, "item": st.Item, "starred": st.Starred, "opened": st.LastOpened})
	}

	ctx := engine.NewContext(app, ws.Id, u1.Id, now)
	for _, tc := range c.Cases {
		var serverOnly string
		if json.Unmarshal(tc.Expected, &serverOnly) == nil && serverOnly == "server-only" {
			continue // the offline evaluator declines these; the server answers them, which the engine tests cover
		}
		var want []string
		if err := json.Unmarshal(tc.Expected, &want); err != nil {
			t.Fatalf("%s: %v", tc.Name, err)
		}
		t.Run(tc.Name, func(t *testing.T) {
			docText := strings.ReplaceAll(string(tc.Doc), `"u2"`, `"`+u2.Id+`"`)
			doc, err := smart.Parse([]byte(docText))
			if err != nil {
				t.Fatalf("parse: %v", err)
			}
			var got []string
			cursor := ""
			for {
				res, err := engine.Evaluate(ctx, doc, cursor, 5, false)
				if err != nil {
					t.Fatal(err)
				}
				for _, r := range res.Rows {
					if r.Item != nil {
						got = append(got, r.Item.ID)
					}
				}
				if res.NextCursor == "" {
					break
				}
				cursor = res.NextCursor
			}
			sort.Strings(got)
			sort.Strings(want)
			if fmt.Sprint(got) != fmt.Sprint(want) {
				t.Errorf("got %v, want %v", got, want)
			}
		})
	}
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}
