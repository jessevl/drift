// @file rows_test.go
// @description Tests of smart folders over records: rules on member, date, select, checkbox and text fields named by field name across bases, the base and folder scope, sorting by a date field, a base without the field, counts, and the query plan of the per-base statement.
package engine_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/smart"
	"drift/internal/smart/engine"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func TestSmartFoldersOverRecords(t *testing.T) {
	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)
	me := testutil.CreateUser(t, app, "me@example.com")
	ana := testutil.CreateUser(t, app, "ana@example.com")
	ws := testutil.CreateWorkspace(t, app, me, "Team")
	testutil.AddMember(t, app, ws, ana, "member")
	folder := testutil.CreateItem(t, app, ws, "", "Work", "folder")

	newBase := func(parent, name, doc string) string {
		rec := testutil.CreateItem(t, app, ws, parent, name, "base")
		rec.Set("doc", doc)
		if err := app.Save(rec); err != nil {
			t.Fatal(err)
		}
		return rec.Id
	}
	// Two bases call their fields the same names with other ids; a third has no "Assignee".
	launch := newBase(folder.Id, "Launch.dbase", `{"version":1,"primaryField":"f_n","fieldOrder":["f_n","f_who","f_due","f_st","f_ok"],"fields":{
		"f_n":{"id":"f_n","name":"Name","type":"text"},
		"f_who":{"id":"f_who","name":"Assignee","type":"member"},
		"f_due":{"id":"f_due","name":"Due","type":"date"},
		"f_st":{"id":"f_st","name":"Status","type":"status","config":{"options":[{"id":"o1","name":"Open"},{"id":"o2","name":"Done"}]}},
		"f_ok":{"id":"f_ok","name":"Approved","type":"checkbox"}},"views":{},"viewOrder":[]}`)
	hiring := newBase("", "Hiring.dbase", `{"version":1,"primaryField":"g_n","fieldOrder":["g_n","g_who","g_due"],"fields":{
		"g_n":{"id":"g_n","name":"Candidate","type":"text"},
		"g_who":{"id":"g_who","name":"assignee","type":"member","config":{"multiple":true}},
		"g_due":{"id":"g_due","name":"DUE","type":"date"}},"views":{},"viewOrder":[]}`)
	newBase("", "Notes.dbase", `{"version":1,"primaryField":"h_n","fieldOrder":["h_n"],"fields":{"h_n":{"id":"h_n","name":"Name","type":"text"}},"views":{},"viewOrder":[]}`)

	row := func(base, id, data string) {
		t.Helper()
		_, err := app.DB().NewQuery(`INSERT INTO base_rows (id, created, updated, workspace, base, "order", data, search, deleted) VALUES ({:id}, '2026-10-01 10:00:00.000Z', '2026-10-01 10:00:00.000Z', {:ws}, {:b}, {:id}, {:d}, '', '')`).
			Bind(dbx.Params{"id": id, "ws": ws.Id, "b": base, "d": data}).Execute()
		if err != nil {
			t.Fatal(err)
		}
	}
	// Now is Wednesday 2026-10-14; the week runs Monday 12 to Sunday 18.
	row(launch, "launchrow000001", `{"f_n":"Book venue","f_who":"`+me.Id+`","f_due":"2026-10-16","f_st":"o1","f_ok":true}`)
	row(launch, "launchrow000002", `{"f_n":"Print flyers","f_who":"`+me.Id+`","f_due":"2026-10-30","f_st":"o2"}`)
	row(launch, "launchrow000003", `{"f_n":"Cater","f_who":"`+ana.Id+`","f_due":"2026-10-13"}`)
	row(hiring, "hiringrow000001", `{"g_n":"Rui","g_who":["`+ana.Id+`","`+me.Id+`"],"g_due":{"start":"2026-10-12"}}`)
	row(hiring, "hiringrow000002", `{"g_n":"Mia","g_who":["`+ana.Id+`"],"g_due":"2026-10-15"}`)

	ctx := engine.Context{App: app, Workspace: ws.Id, UserID: me.Id, Now: time.Date(2026, 10, 14, 15, 0, 0, 0, time.UTC), Loc: time.UTC}
	run := func(rules, scope, sortBy string) []string {
		t.Helper()
		raw := `{"version":1,"show":["row"],"scope":` + scope + `,"root":` + rules + `,"display":{"view":"list","groupBy":"none","sortBy":"` + sortBy + `","sortDir":"asc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
		doc, err := smart.Parse([]byte(raw))
		if err != nil {
			t.Fatalf("parse: %v", err)
		}
		res, err := engine.Evaluate(ctx, doc, "", 50, true)
		if err != nil {
			t.Fatal(err)
		}
		var titles []string
		for _, r := range res.Rows {
			if r.Kind != "row" || r.Record == nil {
				t.Fatalf("a records folder answered %+v", r)
			}
			titles = append(titles, r.Record.Title)
		}
		return titles
	}
	whole := `{"kind":"workspace"}`
	mineThisWeek := `{"op":"all","rules":[{"field":"cell_person","column":"Assignee","op":"is","value":["me"]},{"field":"cell_date","column":"due","op":"is_this_week"}]}`
	if got := strings.Join(run(mineThisWeek, whole, "due"), ","); got != "Rui,Book venue" {
		t.Errorf("assigned to me, due this week = %s", got)
	}
	if got := strings.Join(run(mineThisWeek, `{"kind":"folder","folder":"`+folder.Id+`","subtree":true}`, "due"), ","); got != "Book venue" {
		t.Errorf("in the Work folder = %s", got)
	}
	cases := map[string]string{
		`{"op":"all","rules":[{"field":"cell_option","column":"Status","op":"is","value":"done"}]}`:                                                           "Print flyers",
		`{"op":"all","rules":[{"field":"cell_option","column":"Status","op":"is_not","value":"Done"},{"field":"base","op":"is","value":["` + launch + `"]}]}`: "Book venue,Cater",
		`{"op":"all","rules":[{"field":"cell_checkbox","column":"Approved","op":"is_checked"}]}`:                                                              "Book venue",
		`{"op":"all","rules":[{"field":"cell_date","column":"Due","op":"is_overdue"}]}`:                                                                       "Cater,Rui",
		`{"op":"all","rules":[{"field":"cell_person","column":"Assignee","op":"is_not","value":["me"]}]}`:                                                     "Cater,Mia",
		`{"op":"any","rules":[{"field":"name","op":"starts_with","value":"pr"},{"field":"cell_text","column":"Candidate","op":"contains","value":"mi"}]}`:     "Mia,Print flyers",
		`{"op":"all","rules":[{"field":"tag","op":"has_any","value":["x"]}]}`:                                                                                 "",
	}
	for rules, want := range cases {
		if got := strings.Join(run(rules, whole, "name"), ","); got != want {
			t.Errorf("%s = %q, want %q", rules, got, want)
		}
	}

	// Counts run the same statements, capped.
	doc, _ := smart.Parse([]byte(`{"version":1,"show":["row"],"scope":{"kind":"workspace"},"root":` + mineThisWeek + `,"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`))
	n, err := engine.CountDoc(ctx, doc, time.Now().Add(time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if out, _ := json.Marshal(n); string(out) != `{"total":2,"capped":false}` {
		t.Errorf("count = %s", out)
	}

	// Records are shown on their own and every field rule names its field.
	for _, bad := range []string{
		`{"version":1,"show":["row","page"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[]},"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`,
		`{"version":1,"show":["row"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"cell_date","op":"is_today"}]},"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`,
		`{"version":1,"show":["row"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"name","column":"x","op":"is","value":"a"}]},"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`,
	} {
		if _, err := smart.Parse([]byte(bad)); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}

	// One base's statement starts from its live rows.
	plan := testutil.ExplainPlan(t, app, `SELECT r.id FROM base_rows r WHERE r.base = {:b} AND r.deleted = '' AND json_extract(r.data, '$."f_who"') = {:me} ORDER BY r.updated LIMIT 51`, dbx.Params{"b": launch, "me": me.Id})
	if !strings.Contains(plan, "USING INDEX idx_base_rows") {
		t.Errorf("the per-base statement does not use a base_rows index:\n%s", plan)
	}
	plan = testutil.ExplainPlan(t, app, `SELECT id FROM items WHERE workspace = {:ws} AND type = 'base' AND deleted = '' AND hidden = 0 ORDER BY updated DESC, id LIMIT 51`, dbx.Params{"ws": ws.Id})
	if strings.Contains(plan, "SCAN items") {
		t.Errorf("listing the bases scans the items:\n%s", plan)
	}

	// A statement timeout makes the answer partial instead of failing.
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	res, err := bases.SmartRows(gone, app, bases.SmartRowQuery{Workspace: ws.Id, Me: me.Id, Root: bases.SmartNode{}, Sort: "modified"})
	if err != nil && !strings.Contains(err.Error(), "cancel") {
		t.Fatal(err)
	}
	if err == nil && !res.Partial && len(res.Rows) > 0 {
		t.Errorf("a cancelled evaluation answered in full: %+v", res)
	}
}
