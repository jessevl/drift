// @file engine_test.go
// @description Table-driven evaluation tests for every catalog field of the smart-folder engine against a temporary PocketBase app: positive, negative and missing values, `me`, time zone day boundaries, groups, trashed and hidden rows, deleted references.
package engine_test

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/smart"
	"drift/internal/smart/engine"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

// fixture is a small workspace with known items (task list files among them) and per-user state. "Now" is Wednesday 2026-10-14 15:00 UTC,
// which is 08:00 on the same day for u1 (America/Los_Angeles, UTC-7).
type fixture struct {
	t      *testing.T
	app    *tests.TestApp
	u1, u2 *core.Record
	ws     *core.Record
	ids    map[string]string // name -> id
}

var now = time.Date(2026, 10, 14, 15, 0, 0, 0, time.UTC)

func newFixture(t *testing.T) *fixture {
	t.Helper()
	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)
	u1 := testutil.CreateUser(t, app, "one@example.com")
	u1.Set("timezone", "America/Los_Angeles")
	if err := app.Save(u1); err != nil {
		t.Fatal(err)
	}
	u2 := testutil.CreateUser(t, app, "two@example.com")
	ws := testutil.CreateWorkspace(t, app, u1, "Team")
	testutil.AddMember(t, app, ws, u2, "member")
	f := &fixture{t: t, app: app, u1: u1, u2: u2, ws: ws, ids: map[string]string{}}
	f.build()
	return f
}

type spec struct {
	name, parent, typ, mime string
	size                    int
	tags                    string
	updated, created        string
	taken                   string
	takenOffset             int
	createdBy, updatedBy    string
	hidden                  bool
	trashed                 bool
}

func (f *fixture) add(s spec) string {
	f.t.Helper()
	col, _ := f.app.FindCollectionByNameOrId("items")
	rec := core.NewRecord(col)
	rec.Set("workspace", f.ws.Id)
	rec.Set("parent", f.ids[s.parent])
	rec.Set("name", s.name)
	rec.Set("type", s.typ)
	if s.typ == "smart" {
		rec.Set("doc", smart.EmptyDoc)
	}
	if s.typ == "tasks" {
		rec.Set("doc", `{"sections":[],"viewSettings":{}}`)
	}
	if s.tags != "" {
		rec.Set("tags", s.tags)
	}
	if err := f.app.Save(rec); err != nil {
		f.t.Fatalf("add %s: %v", s.name, err)
	}
	updated, created := s.updated, s.created
	if updated == "" {
		updated = "2026-10-01 10:00:00.000Z"
	}
	if created == "" {
		created = "2026-01-01 10:00:00.000Z"
	}
	_, err := f.app.DB().NewQuery("UPDATE items SET updated = {:u}, created = {:c}, mime = {:m}, size = {:s}, takenAt = {:t}, takenOffset = {:off}, createdBy = {:cb}, updatedBy = {:ub}, hidden = {:h} WHERE id = {:id}").
		Bind(dbx.Params{"u": updated, "c": created, "m": s.mime, "s": s.size, "t": s.taken, "off": offsetOrNull(s.takenOffset), "cb": orID(s.createdBy, f.u1.Id), "ub": orID(s.updatedBy, f.u1.Id), "h": s.hidden, "id": rec.Id}).Execute()
	if err != nil {
		f.t.Fatal(err)
	}
	if s.trashed {
		if _, err := f.app.DB().NewQuery("UPDATE items SET deleted = '2026-10-10 00:00:00.000Z', deletedRoot = id WHERE id = {:id}").Bind(dbx.Params{"id": rec.Id}).Execute(); err != nil {
			f.t.Fatal(err)
		}
	}
	f.ids[s.name] = rec.Id
	return rec.Id
}

// offsetOrNull is the photo's UTC offset in minutes east, or NULL (unknown) for zero.
func offsetOrNull(minutes int) any {
	if minutes == 0 {
		return nil
	}
	return minutes
}

func orID(v, def string) string {
	if v == "" {
		return def
	}
	return v
}

func (f *fixture) state(user *core.Record, name string, starred bool, opened string) {
	f.t.Helper()
	col, _ := f.app.FindCollectionByNameOrId("user_item_state")
	rec := core.NewRecord(col)
	rec.Set("user", user.Id)
	rec.Set("item", f.ids[name])
	rec.Set("starred", starred)
	if opened != "" {
		rec.Set("lastOpened", opened)
	}
	if err := f.app.Save(rec); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) build() {
	f.add(spec{name: "House", typ: "folder"})
	f.add(spec{name: "Kitchen", parent: "House", typ: "folder"})
	f.add(spec{name: "Archive", typ: "folder"})
	f.add(spec{name: "invoice.pdf", parent: "House", typ: "file", mime: "application/pdf", size: 2_000_000, tags: `["tax","2026"]`,
		updated: "2026-10-13 10:00:00.000Z", created: "2026-09-01 10:00:00.000Z", updatedBy: f.u2.Id})
	f.add(spec{name: "holiday.jpg", parent: "Kitchen", typ: "file", mime: "image/jpeg", size: 4_000_000, updated: "2026-09-01 10:00:00.000Z",
		taken: "2026-10-13 22:00:00.000Z", takenOffset: 300})
	f.add(spec{name: "Plan.dpage", parent: "Archive", typ: "page", tags: `["tax"]`, updated: "2026-10-14 06:30:00.000Z"})
	f.add(spec{name: "Big.zip", typ: "file", mime: "application/zip", size: 300_000_000, updated: "2026-02-01 10:00:00.000Z"})
	f.add(spec{name: "Ideas.dboard", typ: "whiteboard", updated: "2026-10-12 10:00:00.000Z"})
	f.add(spec{name: "gone.pdf", typ: "file", mime: "application/pdf", tags: `["tax"]`, trashed: true})
	f.add(spec{name: ".DS_Store", typ: "file", mime: "application/octet-stream", tags: `["tax"]`, hidden: true})
	f.add(spec{name: "Chores.dtasks", parent: "House", typ: "tasks", tags: `["home"]`, updated: "2026-10-05 10:00:00.000Z"})
	f.state(f.u1, "invoice.pdf", true, "2026-10-13 09:00:00.000Z")
	f.state(f.u1, "Plan.dpage", false, "2025-01-01 09:00:00.000Z")
	f.state(f.u2, "Big.zip", true, "")
}

// run evaluates a document as u1 and returns the sorted names of the rows.
func (f *fixture) run(docJSON string, as ...*core.Record) []string {
	f.t.Helper()
	user := f.u1
	if len(as) > 0 {
		user = as[0]
	}
	doc, err := smart.Parse([]byte(docJSON))
	if err != nil {
		f.t.Fatalf("parse %s: %v", docJSON, err)
	}
	ctx := engine.NewContext(f.app, f.ws.Id, user.Id, now)
	var names []string
	cursor := ""
	for page := 0; page < 20; page++ {
		res, err := engine.Evaluate(ctx, doc, cursor, 3, false)
		if err != nil {
			f.t.Fatalf("evaluate %s: %v", docJSON, err)
		}
		for _, r := range res.Rows {
			if r.Item != nil {
				names = append(names, r.Item.Name)
			}
		}
		if res.NextCursor == "" {
			break
		}
		cursor = res.NextCursor
	}
	sort.Strings(names)
	return names
}

func mk(show string, root string) string {
	return fmt.Sprintf(`{"version":1,"show":[%s],"scope":{"kind":"workspace"},"root":%s,"display":{"view":"list","groupBy":"none","sortBy":"name","sortDir":"asc"},`+
		`"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`, show, root)
}

func all(rules ...string) string { return `{"op":"all","rules":[` + strings.Join(rules, ",") + `]}` }
func anyOf(rules ...string) string {
	return `{"op":"any","rules":[` + strings.Join(rules, ",") + `]}`
}
func rule(field, op string, value ...string) string {
	if len(value) == 0 {
		return fmt.Sprintf(`{"field":%q,"op":%q}`, field, op)
	}
	return fmt.Sprintf(`{"field":%q,"op":%q,"value":%s}`, field, op, value[0])
}

func TestFieldsEvaluate(t *testing.T) {
	f := newFixture(t)
	h := f.ids["House"]
	cases := []struct {
		name string
		doc  string
		want []string
	}{
		{"everything, no rules, skips trashed and hidden", mk(``, all()), []string{"Archive", "Bases", "Big.zip", "Chores.dtasks", "House", "Ideas.dboard", "Inbox.dtasks", "Journal", "Kitchen", "Pages", "Plan.dpage", "Tasks", "Whiteboards", "holiday.jpg", "invoice.pdf"}},
		{"show pages and boards", mk(`"page","board"`, all()), []string{"Ideas.dboard", "Plan.dpage"}},
		{"show folders", mk(`"folder"`, all()), []string{"Archive", "Bases", "House", "Journal", "Kitchen", "Pages", "Tasks", "Whiteboards"}},
		{"show photos", mk(`"photo"`, all()), []string{"holiday.jpg"}},
		{"show files (photos are files)", mk(`"file"`, all()), []string{"Big.zip", "holiday.jpg", "invoice.pdf"}},

		{"kind is pdf", mk(`"file"`, all(rule("kind", "is", `["pdf"]`))), []string{"invoice.pdf"}},
		{"kind is not pdf", mk(`"file"`, all(rule("kind", "is_not", `["pdf"]`))), []string{"Big.zip", "holiday.jpg"}},
		{"kind is archive or image", mk(`"file"`, all(rule("kind", "is", `["archive","image"]`))), []string{"Big.zip", "holiday.jpg"}},

		{"name contains (trigram)", mk(``, all(rule("name", "contains", `"voice"`))), []string{"invoice.pdf"}},
		{"name contains (short)", mk(``, all(rule("name", "contains", `"zi"`))), []string{"Big.zip"}},
		{"name starts with", mk(``, all(rule("name", "starts_with", `"hol"`))), []string{"holiday.jpg"}},
		{"name is, ignoring case", mk(``, all(rule("name", "is", `"HOUSE"`))), []string{"House"}},

		{"tag has any", mk(``, all(rule("tag", "has_any", `["tax"]`))), []string{"Plan.dpage", "invoice.pdf"}},
		{"task list files are found by their tag (no task rule needed)", mk(``, all(rule("tag", "has_any", `["home"]`))), []string{"Chores.dtasks"}},
		{"task list files are found by name", mk(``, all(rule("name", "contains", `"chores"`))), []string{"Chores.dtasks"}},
		{"tasks inside a list are not results", mk(``, all(rule("name", "contains", `"tax"`))), nil},
		{"tag has all", mk(`"file","page"`, all(rule("tag", "has_all", `["tax","2026"]`))), []string{"invoice.pdf"}},
		{"tag has none matches the untagged", mk(`"file","page"`, all(rule("tag", "has_none", `["tax"]`))), []string{"Big.zip", "holiday.jpg"}},
		{"has no tags", mk(`"file","page"`, all(rule("tag", "has_no_tags"))), []string{"Big.zip", "holiday.jpg"}},

		{"last changed by u2", mk(`"file"`, all(rule("person", "modified_by", `["`+f.u2.Id+`"]`))), []string{"invoice.pdf"}},
		{"last changed by is not u2", mk(`"file"`, all(rule("person", "not_modified_by", `["`+f.u2.Id+`"]`))), []string{"Big.zip", "holiday.jpg"}},

		{"modified in the last 2 days (user days)", mk(`"file","page","board"`, all(rule("modified", "in_last", `{"n":2,"unit":"days"}`))), []string{"Ideas.dboard", "Plan.dpage", "invoice.pdf"}},
		{"modified today (local day starts 07:00Z)", mk(`"page"`, all(rule("modified", "is_today"))), nil},
		{"modified older than 3 months", mk(`"file"`, all(rule("modified", "older_than", `{"n":3,"unit":"months"}`))), []string{"Big.zip"}},
		{"created before", mk(`"file"`, all(rule("created", "before", `{"date":"2026-02-01"}`))), []string{"Big.zip", "holiday.jpg"}},
		{"taken today is the photo's local day, not the UTC day", mk(`"photo"`, all(rule("taken", "is_today"))), []string{"holiday.jpg"}},
		{"taken on the UTC day of the instant is not the local day", mk(`"photo"`, all(rule("taken", "between", `{"from":"2026-10-13","to":"2026-10-13"}`))), nil},
		{"taken between the local days", mk(`"photo"`, all(rule("taken", "between", `{"from":"2026-10-14","to":"2026-10-14"}`))), []string{"holiday.jpg"}},
		{"taken does not apply to plain files", mk(`"file"`, all(rule("taken", "is_this_month"))), nil},
		{"taken applies once photos are shown", mk(`"file","photo"`, all(rule("taken", "is_this_month"))), []string{"holiday.jpg"}},

		{"opened within 7 days", mk(`"file","page"`, all(rule("opened", "within", `{"n":7,"unit":"days"}`))), []string{"invoice.pdf"}},
		{"opened longer ago than 6 months", mk(`"file","page"`, all(rule("opened", "older_than", `{"n":6,"unit":"months"}`))), []string{"Plan.dpage"}},
		{"never opened", mk(`"file","page"`, all(rule("opened", "never"))), []string{"Big.zip", "holiday.jpg"}},
		{"starred (per user)", mk(`"file"`, all(rule("starred", "is", `true`))), []string{"invoice.pdf"}},
		{"not starred", mk(`"file"`, all(rule("starred", "is", `false`))), []string{"Big.zip", "holiday.jpg"}},
		{"starred is not true", mk(`"file"`, all(rule("starred", "is_not", `true`))), []string{"Big.zip", "holiday.jpg"}},

		{"location in House with subfolders", mk(``, all(rule("location", "in", `{"folder":"`+h+`","subtree":true}`))), []string{"Chores.dtasks", "Kitchen", "holiday.jpg", "invoice.pdf"}},
		{"location directly in House", mk(``, all(rule("location", "in", `{"folder":"`+h+`","subtree":false}`))), []string{"Chores.dtasks", "Kitchen", "invoice.pdf"}},
		{"location not in House", mk(`"file"`, all(rule("location", "not_in", `{"folder":"`+h+`","subtree":true}`))), []string{"Big.zip"}},
		{"location of a missing folder matches nothing", mk(``, all(rule("location", "in", `{"folder":"nope0000000000","subtree":true}`))), nil},
		{"not in a missing folder also matches nothing", mk(``, all(rule("location", "not_in", `{"folder":"nope0000000000","subtree":true}`))), nil},

		{"location directly in the workspace root", mk(`"file"`, all(rule("location", "in", `{"folder":"root","subtree":false}`))), []string{"Big.zip"}},
		{"size greater than", mk(`"file"`, all(rule("size", "greater_than", `3000000`))), []string{"Big.zip", "holiday.jpg"}},
		{"size less than", mk(`"file"`, all(rule("size", "less_than", `3000000`))), []string{"invoice.pdf"}},
		{"size between", mk(`"file"`, all(rule("size", "between", `{"min":1000000,"max":2500000}`))), []string{"invoice.pdf"}},
		{"size does not apply to pages", mk(`"page"`, all(rule("size", "greater_than", `1`))), nil},

		{"any group", mk(`"file"`, anyOf(rule("kind", "is", `["pdf"]`), rule("kind", "is", `["archive"]`))), []string{"Big.zip", "invoice.pdf"}},
		{"nested group", mk(`"file","page"`, all(anyOf(rule("tag", "has_any", `["tax"]`), rule("kind", "is", `["archive"]`)), rule("starred", "is", `false`))), []string{"Big.zip", "Plan.dpage"}},
		{"a rule that does not apply inside any still lets the other match", mk(`"page","file"`, anyOf(rule("tag", "has_any", `["tax"]`), rule("size", "greater_than", `3000000`))), []string{"Big.zip", "Plan.dpage", "holiday.jpg", "invoice.pdf"}},
		{"a scope", `{"version":1,"show":[],"scope":{"kind":"folder","folder":"` + h + `","subtree":false},"root":` + all(rule("tag", "has_any", `["tax"]`)) + `,"display":{"view":"list","groupBy":"none","sortBy":"name","sortDir":"asc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`, []string{"invoice.pdf"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := f.run(c.doc)
			if fmt.Sprint(got) != fmt.Sprint(c.want) {
				t.Errorf("got %v, want %v", got, c.want)
			}
		})
	}
}

func TestMeResolvesPerRequester(t *testing.T) {
	f := newFixture(t)
	starred := mk(`"file"`, all(rule("starred", "is", `true`)))
	if got := f.run(starred, f.u2); fmt.Sprint(got) != "[Big.zip]" {
		t.Errorf("starred is per user, u2 sees %v", got)
	}
}

func TestTimeZoneDayBoundaries(t *testing.T) {
	f := newFixture(t)
	// Plan.dpage was changed at 06:30Z on the 14th: still the 13th for u1 (UTC-7), already the 14th for UTC.
	doc := mk(`"page"`, all(rule("modified", "is_today")))
	if got := f.run(doc, f.u1); len(got) != 0 {
		t.Errorf("Los Angeles: %v", got)
	}
	if got := f.run(doc, f.u2); fmt.Sprint(got) != "[Plan.dpage]" {
		t.Errorf("UTC: %v", got)
	}
}

func TestWeekStartPreference(t *testing.T) {
	f := newFixture(t)
	// Wednesday 14th: the Monday week starts on the 12th, the Sunday week on the 11th.
	f.add(spec{name: "Sunday note", typ: "page", updated: "2026-10-11 20:00:00.000Z"})
	doc := mk(`"page"`, all(rule("modified", "is_this_week")))
	if got := f.run(doc); fmt.Sprint(got) != "[Plan.dpage]" {
		t.Errorf("monday week: %v", got)
	}
	if _, err := f.app.DB().NewQuery(`UPDATE users SET preferences = '{"weekStart":"sunday"}' WHERE id = {:id}`).Bind(dbx.Params{"id": f.u1.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if got := f.run(doc); fmt.Sprint(got) != "[Plan.dpage Sunday note.dpage]" {
		t.Errorf("sunday week: %v", got)
	}
}

func TestSortsAndPagesAcrossArms(t *testing.T) {
	f := newFixture(t)
	for _, by := range []string{"modified", "created", "name", "size", "taken"} {
		for _, dir := range []string{"asc", "desc"} {
			doc := strings.Replace(mk(``, all()), `"sortBy":"name","sortDir":"asc"`, fmt.Sprintf(`"sortBy":%q,"sortDir":%q`, by, dir), 1)
			parsed, err := smart.Parse([]byte(doc))
			if err != nil {
				t.Fatal(err)
			}
			ctx := engine.NewContext(f.app, f.ws.Id, f.u1.Id, now)
			var paged []string
			cursor := ""
			for {
				res, err := engine.Evaluate(ctx, parsed, cursor, 2, false)
				if err != nil {
					t.Fatalf("%s %s: %v", by, dir, err)
				}
				for _, r := range res.Rows {
					if r.Item != nil {
						paged = append(paged, r.Item.ID)
					}
				}
				if res.NextCursor == "" {
					break
				}
				cursor = res.NextCursor
			}
			whole, err := engine.Evaluate(ctx, parsed, "", 200, true)
			if err != nil {
				t.Fatal(err)
			}
			var one []string
			for _, r := range whole.Rows {
				if r.Item != nil {
					one = append(one, r.Item.ID)
				}
			}
			if fmt.Sprint(paged) != fmt.Sprint(one) {
				t.Errorf("%s %s: pages %v differ from one page %v", by, dir, paged, one)
			}
			seen := map[string]bool{}
			for _, id := range one {
				if seen[id] {
					t.Errorf("%s %s: %s listed twice", by, dir, id)
				}
				seen[id] = true
			}
			if whole.Total == nil || *whole.Total != len(one) {
				t.Errorf("%s %s: total %v, rows %d", by, dir, whole.Total, len(one))
			}
		}
	}
}

func TestPagingIsStableUnderInserts(t *testing.T) {
	f := newFixture(t)
	doc, _ := smart.Parse([]byte(strings.Replace(mk(`"file"`, all()), `"sortBy":"name"`, `"sortBy":"created"`, 1)))
	ctx := engine.NewContext(f.app, f.ws.Id, f.u1.Id, now)
	first, err := engine.Evaluate(ctx, doc, "", 2, false)
	if err != nil || len(first.Rows) != 2 || first.NextCursor == "" {
		t.Fatalf("first page: %v %v", first, err)
	}
	f.add(spec{name: "Late arrival.pdf", typ: "file", mime: "application/pdf", created: "2030-01-01 00:00:00.000Z"}) // sorts after everything by creation time
	second, err := engine.Evaluate(ctx, doc, first.NextCursor, 10, false)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, r := range append(first.Rows, second.Rows...) {
		if seen[r.Item.ID] {
			t.Errorf("%s repeated", r.Item.Name)
		}
		seen[r.Item.ID] = true
	}
	if len(seen) != 4 {
		t.Errorf("saw %d files, want the 3 old ones and the new one", len(seen))
	}
}

func TestPlansAndCounts(t *testing.T) {
	f := newFixture(t)
	ctx := engine.NewContext(f.app, f.ws.Id, f.u1.Id, now)
	cases := []struct {
		name, doc, plan string
	}{
		{"tag drives", mk(`"file"`, all(rule("tag", "has_any", `["tax"]`))), engine.PlanIndexed},
		{"any of seekable rules drives", mk(`"file"`, anyOf(rule("tag", "has_any", `["tax"]`), rule("modified", "is_today"))), engine.PlanIndexed},
		{"any with a broad branch does not", mk(`"file"`, anyOf(rule("tag", "has_any", `["tax"]`), rule("kind", "is", `["pdf"]`))), engine.PlanScan},
		{"no rule, sorted by an indexed key", strings.Replace(mk(`"file"`, all()), `"sortBy":"name"`, `"sortBy":"modified"`, 1), engine.PlanOrderedScan},
		{"no rule, name order", mk(`"file"`, all(rule("kind", "is", `["pdf"]`))), engine.PlanScan},
	}
	for _, c := range cases {
		doc, err := smart.Parse([]byte(c.doc))
		if err != nil {
			t.Fatal(err)
		}
		res, err := engine.Evaluate(ctx, doc, "", 10, true)
		if err != nil {
			t.Fatal(err)
		}
		if res.Plan != c.plan {
			t.Errorf("%s: plan %s, want %s", c.name, res.Plan, c.plan)
		}
	}
	doc, _ := smart.Parse([]byte(mk(`"file"`, all(rule("tag", "has_none", `["tax"]`)))))
	res, _ := engine.Evaluate(ctx, doc, "", 1, true)
	if res.Total == nil || *res.Total != 2 || res.TotalCapped || res.NextCursor == "" {
		t.Errorf("count: %+v", res)
	}
	_ = json.Marshal
}

// A stored smart folder that still has task rules evaluates as an item-level one.
func TestStoredDocWithTaskRulesEvaluates(t *testing.T) {
	f := newFixture(t)
	old := strings.Replace(mk(`"task","file"`, all(rule("assignee", "is", `["me"]`), rule("kind", "is", `["pdf"]`))), `"sortBy":"name"`, `"sortBy":"due"`, 1)
	doc, err := smart.ParseString(old)
	if err != nil {
		t.Fatal(err)
	}
	ctx := engine.NewContext(f.app, f.ws.Id, f.u1.Id, now)
	res, err := engine.Evaluate(ctx, doc, "", 10, true)
	if err != nil || len(res.Rows) != 1 || res.Rows[0].Item.Name != "invoice.pdf" {
		t.Errorf("rows %+v, err %v", res.Rows, err)
	}
	// A folder that showed only tasks shows nothing, and never fails.
	only, err := smart.ParseString(mk(`"task"`, all(rule("due", "is_today"))))
	if err != nil {
		t.Fatal(err)
	}
	res, err = engine.Evaluate(ctx, only, "", 10, true)
	if err != nil || len(res.Rows) != 0 || res.Total == nil || *res.Total != 0 {
		t.Errorf("tasks-only: %+v, err %v", res, err)
	}
}
