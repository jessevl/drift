// @file wordless_test.go
// @description Tests the wordless search: filters without a query list the newest matching items, and due=soon lists open tasks due in the next week.
package search_test

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

func TestFilterOnlySearchListsNewestMatchesWithoutAQuery(t *testing.T) {
	w := newWorld(t)
	first := w.item("", "Alpha.pdf", types.TypeFile)
	second := w.item("", "Beta.pdf", types.TypeFile)
	other := w.item("", "Gamma.bin", types.TypeFile)
	set := func(id, updated, mime string) {
		if _, err := w.s.App.DB().NewQuery("UPDATE items SET updated = {:u}, mime = {:m} WHERE id = {:id}").
			Bind(map[string]any{"u": updated, "m": mime, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	set(first.Id, "2024-01-01 00:00:00.000Z", "application/pdf")
	set(second.Id, "2025-01-01 00:00:00.000Z", "application/pdf")
	set(other.Id, "2026-01-01 00:00:00.000Z", "application/octet-stream")

	if got := w.names("", "kinds", "pdf"); !eq(got, []string{"Beta.pdf", "Alpha.pdf"}) {
		t.Fatalf("kinds=pdf without q: %v", got)
	}
	if got := w.names("", "kinds", "pdf", "limit", "1"); !eq(got, []string{"Beta.pdf"}) {
		t.Fatalf("limit: %v", got)
	}
	if got := w.names("", "types", "file"); len(got) != 3 || got[0] != "Gamma.bin" {
		t.Fatalf("types=file without q: %v", got)
	}
	trashed := w.item("", "Gone.pdf", types.TypeFile)
	set(trashed.Id, "2027-01-01 00:00:00.000Z", "application/pdf")
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET deleted = '2027-01-02 00:00:00.000Z' WHERE id = {:id}").Bind(map[string]any{"id": trashed.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if got := w.names("", "kinds", "pdf"); !eq(got, []string{"Beta.pdf", "Alpha.pdf"}) {
		t.Fatalf("a trashed item was listed: %v", got)
	}
	// No query and no filter is still a bad request; so is a stranger.
	if code, _ := w.search(w.token, url.Values{}); code != http.StatusBadRequest {
		t.Fatalf("empty request = %d, want 400", code)
	}
	if code, _ := w.search(w.other, url.Values{"kinds": {"pdf"}}); code != http.StatusForbidden {
		t.Fatalf("a non-member = %d, want 403", code)
	}
}

func TestDueSoonFindsOpenTasksDueInTheNextWeek(t *testing.T) {
	w := newWorld(t)
	list := w.item("", "Chores.dtasks", types.TypeTasks)
	col, _ := w.s.App.FindCollectionByNameOrId("tasks")
	day := func(offset int) string { return time.Now().UTC().AddDate(0, 0, offset).Format("2006-01-02") }
	add := func(title, due string, done bool) {
		rec := core.NewRecord(col)
		rec.Set("workspace", w.ws.Id)
		rec.Set("list", list.Id)
		rec.Set("title", title)
		rec.Set("dueDate", due)
		rec.Set("completed", done)
		if err := w.s.App.Save(rec); err != nil {
			t.Fatal(err)
		}
	}
	add("Pay rent soon", day(3), false)
	add("Pay today", day(0), false)
	add("Pay later", day(8), false)
	add("Pay past", day(-1), false)
	add("Pay done", day(2), true)
	add("Pay undated", "", false)

	titles := func(params url.Values) []string {
		code, res := w.search(w.token, params)
		if code != http.StatusOK {
			t.Fatalf("search %v = %d", params, code)
		}
		var out []string
		for _, task := range res.Tasks {
			out = append(out, task.Title)
		}
		if len(res.Items) != 0 {
			t.Fatalf("due=soon returned items: %v", res.Items)
		}
		return out
	}
	if got := titles(url.Values{"due": {"soon"}}); !eq(got, []string{"Pay today", "Pay rent soon"}) {
		t.Fatalf("due=soon: %v", got)
	}
	if got := titles(url.Values{"due": {"soon"}, "q": {"rent"}}); !eq(got, []string{"Pay rent soon"}) {
		t.Fatalf("due=soon with a word: %v", got)
	}
	if got := titles(url.Values{"due": {"soon"}, "kinds": {"pdf"}}); len(got) != 0 {
		t.Fatalf("an item filter leaves tasks out: %v", got)
	}
	// The client's own date starts the window: a client already in tomorrow does not see what is due today.
	if got := titles(url.Values{"due": {"soon"}, "today": {day(1)}}); !eq(got, []string{"Pay rent soon"}) {
		t.Fatalf("due=soon with the client's date a day ahead: %v", got)
	}
	if code, _ := w.search(w.token, url.Values{"due": {"soon"}, "today": {day(30)}}); code != http.StatusBadRequest {
		t.Fatalf("a far-off today = %d, want 400", code)
	}
	if code, _ := w.search(w.token, url.Values{"due": {"never"}}); code != http.StatusBadRequest {
		t.Fatalf("a bad due = %d, want 400", code)
	}
	if code, _ := w.search(w.other, url.Values{"due": {"soon"}}); code != http.StatusForbidden {
		t.Fatalf("a non-member = %d, want 403", code)
	}
}
