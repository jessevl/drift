// @file filteronly.go
// @description Search without words: a request with only filters (kinds, editor, modified range, types) lists the matching items by last change, and `due=soon` lists the open tasks due in the next few days.
// Used by: search.go (handle, Run).
//
// The palette's chips ("PDFs", "Edited by me", "Due soon") answer from the server this way, so they find items the
// device has not synced. The items listing walks idx_items_updated (workspace, updated, id) newest first and stops at
// the limit; the due tasks walk idx_tasks_dueDate. Neither reads document text.
package search

import (
	"html"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// DueSoonDays is how many days ahead "due soon" looks, today included. The product has no other "soon" window.
const DueSoonDays = 7

// DueSoon is the value of the `due` parameter that selects tasks due within DueSoonDays.
const DueSoon = "soon"

// wordless reports whether a request without a query has anything to answer: a filter, a type or the due window.
func (p Params) wordless() bool {
	return p.Filters.Active() || len(p.Types) > 0 || p.DueSoon || p.Person != ""
}

// dueWindow is the first and last day (YYYY-MM-DD, as tasks store them) of "due soon". The window starts at the
// client's own date when it sent one (`today`), because a task due today must stay in the window near midnight
// outside UTC; without it the UTC date of now is used.
func dueWindow(now time.Time, today string) (string, string) {
	day := now.UTC()
	if parsed, err := time.Parse("2006-01-02", today); err == nil {
		day = parsed
	}
	return day.Format("2006-01-02"), day.AddDate(0, 0, DueSoonDays-1).Format("2006-01-02")
}

// listFiltered returns the items that pass the filters, last changed first.
func listFiltered(app core.App, f filter) ([]ItemResult, error) {
	rows := []ItemResult{}
	err := app.DB().NewQuery(`SELECT ` + resultColumns + `
		FROM items i
		WHERE ` + f.sql + `
		ORDER BY i.updated DESC, i.id DESC
		LIMIT {:limit}`).Bind(f.params).All(&rows)
	for n := range rows {
		rows[n].Match = "name"
	}
	return rows, err
}

// listDueTasks returns the open tasks due within the window, soonest first. Titles carry no highlights (there is no query).
func listDueTasks(app core.App, p Params, scope *scopeRange, now time.Time) ([]TaskResult, error) {
	from, to := dueWindow(now, p.Today)
	params := dbx.Params{"ws": p.Workspace, "limit": p.Limit, "dueFrom": from, "dueTo": to}
	where := "t.workspace = {:ws} AND l.deleted = '' AND l.workspace = {:ws} AND t.completed = 0 AND t.dueDate >= {:dueFrom} AND t.dueDate <= {:dueTo}"
	if scope != nil {
		where += " AND l.path >= {:scopeFrom} AND l.path < {:scopeTo}"
		params["scopeFrom"], params["scopeTo"] = scope.from, scope.to
	}
	rows := []TaskResult{}
	err := app.DB().NewQuery(`SELECT t.id, t.title, t.description, t.dueDate, t.priority, t.list, l.name AS listName, t.completed
		FROM tasks t JOIN items l ON l.id = t.list
		WHERE ` + where + `
		ORDER BY t.dueDate, t.id
		LIMIT {:limit}`).Bind(params).All(&rows)
	for n := range rows {
		rows[n].TitleSnippet = html.EscapeString(rows[n].Title)
		rows[n].DescriptionSnippet = html.EscapeString(rows[n].Description)
	}
	return rows, err
}
