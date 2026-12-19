// @file search.go
// @description GET /api/search: names (trigram, prefix matches first), tags (tags.go), content (bm25 with snippets) and tasks, within a workspace or folder.
// Ported from planneer@a73f6b2:backend/routes.go (handleSearch, searchTasks, searchPages)
//
// The response is {query, items, tasks}. Hidden items are never indexed; trashed ones are (since migration 005, so
// trash and restore stay cheap), and every query filters `deleted = ”`. doc and docText are never selected.
// Used by: internal/server (RegisterRoutes).
package search

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// Limits and thresholds.
const (
	DefaultLimit = 20
	MaxLimit     = 100
	// MinTrigram is the shortest query the trigram index can match; shorter ones use the word index of the names.
	MinTrigram = 3
)

// RegisterRoutes binds GET /api/search.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	r.GET("/api/search", handle).Bind(apis.RequireAuth("users"))
}

// Params is a parsed search request.
type Params struct {
	Query     string
	Workspace string
	Scope     string // folder id, or "" for the whole workspace
	Types     []string
	Limit     int
	// Include selects what is searched: any of "names", "content", "tasks", "rows". Empty means the first three; the
	// records of bases are searched only when "rows" is listed. Typing-time clients ask for names only: content ranking
	// reads every match of a common word.
	Include []string
	// Filters narrow items by glyph kind, last editor and modified range (the same filters as a folder listing).
	// Tasks are not found while one is set: they carry no kind, editor or item time.
	Filters items.ListFilters
	// DueSoon narrows tasks to the open ones due in the next DueSoonDays days. Items have no due date, so none are returned.
	DueSoon bool
	// Today is the client's local date (YYYY-MM-DD) that starts the due window; empty means the UTC date.
	Today string
	// Person keeps photos with a face of the person with this name (`person:Ana` in the query; People, see person.go).
	Person string
}

// ItemResult is one matching item. Match tells how it was found: "name", "tag" or "content".
type ItemResult struct {
	ID      string  `db:"id" json:"id"`
	Name    string  `db:"name" json:"name"`
	Type    string  `db:"type" json:"type"`
	Parent  string  `db:"parent" json:"parent"`
	Path    string  `db:"path" json:"path"`
	Icon    string  `db:"icon" json:"icon"`
	Color   string  `db:"color" json:"color"`
	Mime    string  `db:"mime" json:"mime"`
	Size    float64 `db:"size" json:"size"`
	Updated string  `db:"updated" json:"updated"`
	// UpdatedBy is the user id of the last editor.
	UpdatedBy string `db:"updatedBy" json:"updatedBy"`
	Excerpt   string `db:"excerpt" json:"excerpt"`
	Snippet   string `db:"snippet" json:"snippet,omitempty"`
	// Folders are the names of the folders above the item, outermost first ("" for one the viewer cannot see), so a result can say where it lives.
	Folders []string `db:"-" json:"folders,omitempty"`
	// ThumbsJSON is the thumbnails column of a photo or video (empty for anything else); Thumbs is it parsed, so a result can show its picture.
	ThumbsJSON string            `db:"thumbs" json:"-"`
	Thumbs     map[string]string `db:"-" json:"thumbs,omitempty"`
	Match      string            `db:"-" json:"match"`
	Rank       float64           `db:"rank" json:"-"`
}

// TaskResult is one matching task, with the highlighted title and description.
type TaskResult struct {
	ID                 string  `db:"id" json:"id"`
	Title              string  `db:"title" json:"title"`
	Description        string  `db:"description" json:"description"`
	DueDate            string  `db:"dueDate" json:"dueDate"`
	Priority           string  `db:"priority" json:"priority"`
	List               string  `db:"list" json:"list"`
	ListName           string  `db:"listName" json:"listName"`
	Completed          bool    `db:"completed" json:"completed"`
	TitleSnippet       string  `db:"titleSnippet" json:"titleSnippet"`
	DescriptionSnippet string  `db:"descriptionSnippet" json:"descriptionSnippet"`
	Rank               float64 `db:"rank" json:"rank"`
}

// Response is the body of GET /api/search. Rows are records of bases, never items: their own group.
type Response struct {
	Query string         `json:"query"`
	Items []ItemResult   `json:"items"`
	Tasks []TaskResult   `json:"tasks"`
	Rows  []bases.RowHit `json:"rows"`
}

func errInvalid(msg string) error { return router.NewBadRequestError(msg, nil) }

func handle(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	p := Params{Query: strings.TrimSpace(q.Get("q")), Workspace: q.Get("workspace"), Scope: q.Get("scope"), Limit: DefaultLimit}
	p.Query, p.Person = splitPerson(p.Query)
	if p.Workspace == "" {
		return errInvalid("Query parameter 'workspace' is required")
	}
	if _, err := workspaces.RequireMember(e, p.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if raw := q.Get("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			p.Limit = min(n, MaxLimit)
		}
	}
	if raw := q.Get("include"); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			switch part = strings.TrimSpace(part); part {
			case "names", "content", "tasks", "rows":
				p.Include = append(p.Include, part)
			case "":
			default:
				return errInvalid("include must list names, content, tasks and rows")
			}
		}
	}
	if raw := q.Get("types"); raw != "" {
		for _, t := range strings.Split(raw, ",") {
			if t = strings.TrimSpace(t); t != "" {
				if _, ok := types.ByType(t); !ok {
					return errInvalid("Unknown type " + t)
				}
				p.Types = append(p.Types, t)
			}
		}
	}

	filters, err := items.ParseListFilters(q, time.Now())
	if err != nil {
		return errInvalid(err.Error())
	}
	p.Filters = filters
	switch q.Get("due") {
	case "":
	case DueSoon:
		p.DueSoon = true
	default:
		return errInvalid("due must be " + DueSoon)
	}
	if today := q.Get("today"); today != "" {
		// A local date is never more than a day away from the UTC one; anything else is a mistake or an attempt to probe.
		parsed, err := time.Parse("2006-01-02", today)
		if err != nil || parsed.Sub(time.Now().UTC().Truncate(24*time.Hour)).Abs() > 36*time.Hour {
			return errInvalid("today must be a date within a day of today (YYYY-MM-DD)")
		}
		p.Today = today
	}
	if p.Query == "" && !p.wordless() {
		return errInvalid("Query parameter 'q' is required unless a filter is set")
	}

	res, err := Run(e.App, p)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, res)
}

// Run executes a search. The caller has checked workspace membership.
func Run(app core.App, p Params) (*Response, error) {
	res := &Response{Query: p.Query, Items: []ItemResult{}, Tasks: []TaskResult{}, Rows: []bases.RowHit{}}

	var scope *scopeRange
	if p.Scope != "" {
		s, err := resolveScope(app, p.Workspace, p.Scope)
		if err != nil {
			return nil, err
		}
		scope = s
	}
	f := newFilter(p, scope)

	now := time.Now()
	var items []ItemResult
	var err error
	if p.Query == "" {
		// Filters only: the newest matching items, and the tasks due soon when asked for.
		if !p.DueSoon {
			if items, err = listFiltered(app, f); err != nil {
				return nil, err
			}
			res.Items = append(res.Items, items...)
		} else if !p.narrowed() && wantsTasks(p.Types) {
			if res.Tasks, err = listDueTasks(app, p, scope, now); err != nil {
				return nil, err
			}
		}
		return res, nil
	}
	if p.DueSoon {
		// Items carry no due date: only tasks answer.
		if !p.narrowed() && wantsTasks(p.Types) && p.includes("tasks") {
			if res.Tasks, err = searchTasks(app, p, scope, now); err != nil {
				return nil, err
			}
		}
		return res, nil
	}
	if p.includes("names") {
		if items, err = searchNames(app, p, f); err != nil {
			return nil, err
		}
	}
	// Content is searched for whole words only: ranking every document that has a word starting with one or two
	// letters costs seconds on a large drive, and such a query is a name lookup anyway.
	if p.includes("content") && utf8.RuneCountInString(p.Query) >= MinTrigram {
		// A name match whose text also holds the words gets a snippet of that text, for the preview.
		if err := addTextSnippets(app, p.Query, items); err != nil {
			return nil, err
		}
	}
	// Tags are part of an item's name for finding it: after the name matches, before matches inside text.
	if p.includes("names") && len(items) < p.Limit {
		tagged, err := searchTags(app, p.Query, f, p.Limit-len(items), idSet(items))
		if err != nil {
			return nil, err
		}
		items = append(items, tagged...)
	}
	if p.includes("content") && len(items) < p.Limit && utf8.RuneCountInString(p.Query) >= MinTrigram {
		content, err := searchContent(app, p, f, p.Limit-len(items), idSet(items))
		if err != nil {
			return nil, err
		}
		items = append(items, content...)
	}
	if items != nil {
		if err := addFolderNames(app, items); err != nil {
			return nil, err
		}
		res.Items = items
	}

	if p.includes("tasks") && wantsTasks(p.Types) && !p.narrowed() {
		if res.Tasks, err = searchTasks(app, p, scope, now); err != nil {
			return nil, err
		}
	}
	if p.asked("rows") && len(p.Types) == 0 && !p.narrowed() {
		rs := bases.RowSearch{Workspace: p.Workspace, Query: p.Query, Limit: p.Limit}
		if scope != nil {
			rs.ScopeFrom, rs.ScopeTo = scope.from, scope.to
		}
		if res.Rows, err = bases.SearchRows(app, rs); err != nil {
			return nil, err
		}
	}
	return res, nil
}

// asked reports whether the part was listed by name: rows are only searched when asked for.
func (p Params) asked(part string) bool {
	for _, i := range p.Include {
		if i == part {
			return true
		}
	}
	return false
}

// includes reports whether the part is searched.
func (p Params) includes(part string) bool {
	if len(p.Include) == 0 {
		return true
	}
	for _, i := range p.Include {
		if i == part {
			return true
		}
	}
	return false
}

// wantsTasks reports whether task results are wanted: with a type filter, only when it names tasks.
func wantsTasks(typeFilter []string) bool {
	if len(typeFilter) == 0 {
		return true
	}
	for _, t := range typeFilter {
		if t == types.TypeTasks {
			return true
		}
	}
	return false
}

func idSet(items []ItemResult) map[string]bool {
	out := make(map[string]bool, len(items))
	for _, it := range items {
		out[it.ID] = true
	}
	return out
}

// scopeRange is the path range of a folder's subtree.
type scopeRange struct{ from, to string }

func resolveScope(app core.App, workspace, folder string) (*scopeRange, error) {
	var row struct {
		Workspace string `db:"workspace"`
		Type      string `db:"type"`
		Path      string `db:"path"`
		Deleted   string `db:"deleted"`
	}
	err := app.DB().NewQuery("SELECT workspace, type, path, deleted FROM items WHERE id = {:id}").Bind(dbx.Params{"id": folder}).One(&row)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && (row.Workspace != workspace || row.Deleted != "")) {
		return nil, router.NewNotFoundError("Scope folder not found", nil)
	}
	if err != nil {
		return nil, err
	}
	if row.Type != types.TypeFolder {
		return nil, errInvalid("The scope must be a folder")
	}
	prefix := row.Path + folder + "/"
	return &scopeRange{from: prefix, to: prefix + "\U0010FFFF"}, nil
}

// filter builds the shared WHERE conditions on the items table (aliased i) and their parameters.
type filter struct {
	sql    string
	params dbx.Params
}

func newFilter(p Params, scope *scopeRange) filter {
	f := filter{params: dbx.Params{"ws": p.Workspace, "limit": p.Limit}}
	conds := []string{"i.workspace = {:ws}", "i.deleted = ''", "i.hidden = 0", "NOT (i.type = 'folder' AND i.`index` != '')"}
	if scope != nil {
		conds = append(conds, "i.path >= {:scopeFrom} AND i.path < {:scopeTo}")
		f.params["scopeFrom"], f.params["scopeTo"] = scope.from, scope.to
	}
	if len(p.Types) > 0 {
		marks := make([]string, len(p.Types))
		for n, t := range p.Types {
			key := "type" + strconv.Itoa(n)
			marks[n] = "{:" + key + "}"
			f.params[key] = t
		}
		conds = append(conds, "i.type IN ("+strings.Join(marks, ",")+")")
	}
	if p.Filters.Active() {
		if where := p.Filters.SQL(f.params); where != "" {
			conds = append(conds, "EXISTS (SELECT 1 FROM items WHERE items.rowid = i.rowid AND "+where+")")
		}
	}
	if p.Person != "" {
		conds = append(conds, personCondition)
		f.params["personKey"] = personKey(p.Person)
	}
	f.sql = strings.Join(conds, " AND ")
	return f
}

const resultColumns = `i.id, i.name, i.type, i.parent, i.path, i.icon, i.color, i.mime, i.size, i.updated, i.updatedBy, i.excerpt, CASE WHEN i.mime LIKE 'image/%' OR i.mime LIKE 'video/%' THEN COALESCE(i.thumbs, '') ELSE '' END AS thumbs`

// searchNames finds items by name: prefix matches first, then matches anywhere in the name.
func searchNames(app core.App, p Params, f filter) ([]ItemResult, error) {
	if utf8.RuneCountInString(p.Query) < MinTrigram {
		return shortNames(app, p, f)
	}

	// Two bounded queries instead of one sorted by "starts with": sorting would have to read every match of a common
	// substring. Both stop after `limit` rows.
	prefix, err := trigramQuery(app, f, p.Query, phraseQuery(p.Query, true), nil)
	if err != nil {
		return nil, err
	}
	if len(prefix) >= p.Limit {
		return prefix, nil
	}
	rest, err := trigramQuery(app, f, p.Query, phraseQuery(p.Query, false), idSet(prefix))
	if err != nil {
		return nil, err
	}
	found := append(prefix, rest...)
	// A plural finds the singular ("invoices" finds "Invoice-2026.pdf"): the same two passes with the trailing s cut off.
	for _, stem := range singulars(p.Query) {
		if len(found) >= p.Limit {
			break
		}
		for _, anchored := range []bool{true, false} {
			more, err := trigramQuery(app, f, stem, phraseQuery(stem, anchored), idSet(found))
			if err != nil {
				return nil, err
			}
			found = append(found, more...)
		}
	}
	if len(found) > p.Limit {
		found = found[:p.Limit]
	}
	return found, nil
}

// singulars returns the simple singular forms of a query ending in a plural: "invoices" gives "invoice", "boxes" gives
// "boxe" and "box", "queries" gives "query". Forms shorter than the trigram minimum are left out.
func singulars(query string) []string {
	q := strings.TrimSpace(query)
	var out []string
	add := func(s string) {
		if utf8.RuneCountInString(s) >= MinTrigram {
			out = append(out, s)
		}
	}
	lower := strings.ToLower(q)
	switch {
	case strings.HasSuffix(lower, "ies"):
		add(q[:len(q)-3] + "y")
		add(q[:len(q)-1])
	case strings.HasSuffix(lower, "es"):
		add(q[:len(q)-1])
		add(q[:len(q)-2])
	case strings.HasSuffix(lower, "s") && !strings.HasSuffix(lower, "ss"):
		add(q[:len(q)-1])
	}
	return out
}

// trigramQuery runs one MATCH on items_name_fts and ranks the candidates for query. Rows in skip are left out (they
// were returned by an earlier query).
func trigramQuery(app core.App, f filter, query, match string, skip map[string]bool) ([]ItemResult, error) {
	params := dbx.Params{"match": match}
	for k, v := range f.params {
		params[k] = v
	}
	// A pool of candidates to rank, grown by the rows to skip, so skipped rows cannot crowd out new ones.
	limit := f.params["limit"].(int)
	params["limit"] = candidatePool(limit) + len(skip)

	var rows []ItemResult
	err := app.DB().NewQuery(`SELECT ` + resultColumns + `
		FROM items_name_fts n JOIN items i ON i.rowid = n.rowid
		WHERE items_name_fts MATCH {:match} AND ` + f.sql + `
		LIMIT {:limit}`).Bind(params).All(&rows)
	if err != nil {
		return nil, err
	}
	out := rows[:0]
	for _, r := range rows {
		if !skip[r.ID] {
			r.Match = "name"
			out = append(out, r)
		}
	}
	return rankNames(out, query, limit), nil
}

// shortNames serves queries shorter than a trigram, from the word index of the names: names whose first word starts
// with the query come first, then names with any other word starting with it ("in" finds "Invoice.pdf" and
// "Old invoice.pdf"). A LIKE scan over the name index would read the whole workspace when the prefix is rare.
func shortNames(app core.App, p Params, f filter) ([]ItemResult, error) {
	terms := ftsQuery(p.Query)
	if terms == "" {
		return nil, nil
	}
	first, err := nameWordQuery(app, f, p.Query, "name : (^"+terms+")", nil)
	if err != nil {
		return nil, err
	}
	if len(first) >= p.Limit {
		return first, nil
	}
	rest, err := nameWordQuery(app, f, p.Query, "name : ("+terms+")", idSet(first))
	if err != nil {
		return nil, err
	}
	return append(first, rest...), nil
}

// nameWordQuery runs one MATCH on the name column of items_fts, leaving out the rows in skip.
func nameWordQuery(app core.App, f filter, query, match string, skip map[string]bool) ([]ItemResult, error) {
	params := dbx.Params{"match": match}
	for k, v := range f.params {
		params[k] = v
	}
	limit := f.params["limit"].(int)
	params["limit"] = candidatePool(limit) + len(skip)

	var rows []ItemResult
	err := app.DB().NewQuery(`SELECT ` + resultColumns + `
		FROM items_fts JOIN items i ON i.rowid = items_fts.rowid
		WHERE items_fts MATCH {:match} AND ` + f.sql + `
		LIMIT {:limit}`).Bind(params).All(&rows)
	if err != nil {
		return nil, err
	}
	out := rows[:0]
	for _, r := range rows {
		if !skip[r.ID] {
			r.Match = "name"
			out = append(out, r)
		}
	}
	return rankNames(out, query, limit), nil
}

// addTextSnippets gives every name match whose extracted text (Markdown, PDF, pages, Office documents) also contains
// the query words a highlighted snippet of that text. Match stays "name": the item was found by its name. One FTS
// lookup by rowid per result, and results are capped by the limit, so no ranking over the whole workspace happens.
func addTextSnippets(app core.App, query string, items []ItemResult) error {
	match := ftsQuery(query)
	if match == "" {
		return nil
	}
	for n := range items {
		var snippet string
		err := app.DB().NewQuery(`SELECT snippet(items_fts, 1, char(1), char(2), '…', 16) FROM items_fts
			WHERE items_fts MATCH {:match} AND items_fts.rowid = (SELECT rowid FROM items WHERE id = {:id})`).
			Bind(dbx.Params{"match": "docText : (" + match + ")", "id": items[n].ID}).Row(&snippet)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		items[n].Snippet = markSnippet(snippet)
	}
	return nil
}

// searchContent finds items whose document text matches, best first, with a highlighted snippet.
func searchContent(app core.App, p Params, f filter, limit int, skip map[string]bool) ([]ItemResult, error) {
	match := ftsQuery(p.Query)
	if match == "" {
		return nil, nil
	}
	params := dbx.Params{"match": match}
	for k, v := range f.params {
		params[k] = v
	}
	params["limit"] = limit + len(skip)

	// items_fts columns: 0 = name, 1 = docText, 2 = excerpt.
	//
	// A common word matches hundreds of thousands of documents, and joining every hit to its item row before ranking
	// reads them all (1.2 s at 224,000 hits). The ranking first runs on the FTS table alone and keeps the best `pool`
	// hits; only those are joined to their items and filtered, and only the rows kept get a snippet. When the filter
	// leaves fewer than a page and the pool was full, better-ranked rows may exist outside it, so the full query runs.
	pool := (limit + len(skip)) * contentPoolFactor
	rows, enough, err := contentFromPool(app, match, f, params, pool, limit+len(skip))
	if err != nil {
		return nil, err
	}
	if !enough {
		rows = rows[:0]
		err = app.DB().NewQuery(`SELECT ` + resultColumns + `,
			snippet(items_fts, 1, char(1), char(2), '…', 16) AS snippet,
			bm25(items_fts) AS rank
		FROM items_fts JOIN items i ON i.rowid = items_fts.rowid
		WHERE items_fts MATCH {:match} AND ` + f.sql + `
		ORDER BY rank
		LIMIT {:limit}`).Bind(params).All(&rows)
		if err != nil {
			return nil, err
		}
	}
	out := rows[:0]
	for _, r := range rows {
		if !skip[r.ID] && len(out) < limit {
			r.Snippet = markSnippet(r.Snippet)
			r.Match = "content"
			out = append(out, r)
		}
	}
	return out, nil
}

// contentFromPool answers a content search from the best `pool` hits. enough is false when the answer may be missing
// better-ranked rows (the filter left fewer than want rows and more hits exist), and the caller runs the full query.
func contentFromPool(app core.App, match string, f filter, params dbx.Params, pool, want int) (rows []ItemResult, enough bool, err error) {
	var hits []struct {
		Rid  int64   `db:"rid"`
		Rank float64 `db:"rank"`
	}
	if err = app.DB().NewQuery("SELECT rowid AS rid, bm25(items_fts) AS rank FROM items_fts WHERE items_fts MATCH {:match} ORDER BY rank LIMIT {:pool}").
		Bind(dbx.Params{"match": match, "pool": pool}).All(&hits); err != nil {
		return nil, false, err
	}
	if len(hits) == 0 {
		return nil, true, nil
	}
	list := make([]string, len(hits))
	for i, h := range hits {
		list[i] = strconv.FormatInt(h.Rid, 10)
	}
	var found []struct {
		ItemResult
		Rid int64 `db:"rid"`
	}
	q := `SELECT ` + resultColumns + `, i.rowid AS rid FROM items i WHERE i.rowid IN (` + strings.Join(list, ",") + `) AND ` + f.sql
	if err = app.DB().NewQuery(q).Bind(params).All(&found); err != nil {
		return nil, false, err
	}
	byRid := make(map[int64]int, len(found))
	for i, r := range found {
		byRid[r.Rid] = i
	}
	for _, h := range hits {
		i, ok := byRid[h.Rid]
		if !ok {
			continue
		}
		r := found[i].ItemResult
		r.Rank = h.Rank
		// The snippet needs the FTS row, which one seek by rowid finds.
		if err = app.DB().NewQuery("SELECT snippet(items_fts, 1, char(1), char(2), '…', 16) FROM items_fts WHERE items_fts MATCH {:match} AND rowid = {:rid}").
			Bind(dbx.Params{"match": match, "rid": h.Rid}).Row(&r.Snippet); err != nil {
			return nil, false, err
		}
		rows = append(rows, r)
		if len(rows) == want {
			return rows, true, nil
		}
	}
	return rows, len(hits) < pool, nil
}

// searchTasks finds tasks of live task lists.
func searchTasks(app core.App, p Params, scope *scopeRange, now time.Time) ([]TaskResult, error) {
	match := ftsQuery(p.Query)
	if match == "" {
		return []TaskResult{}, nil
	}
	params := dbx.Params{"match": match, "ws": p.Workspace, "limit": p.Limit}
	where := "t.workspace = {:ws} AND l.deleted = '' AND l.workspace = {:ws}"
	if scope != nil {
		where += " AND l.path >= {:scopeFrom} AND l.path < {:scopeTo}"
		params["scopeFrom"], params["scopeTo"] = scope.from, scope.to
	}

	if p.DueSoon {
		params["dueFrom"], params["dueTo"] = dueWindow(now, p.Today)
		where += " AND t.completed = 0 AND t.dueDate >= {:dueFrom} AND t.dueDate <= {:dueTo}"
	}

	// tasks_fts columns: 0 = title, 1 = description.
	rows := []TaskResult{}
	err := app.DB().NewQuery(`SELECT t.id, t.title, t.description, t.dueDate, t.priority, t.list, l.name AS listName, t.completed,
			highlight(tasks_fts, 0, char(1), char(2)) AS titleSnippet,
			snippet(tasks_fts, 1, char(1), char(2), '…', 12) AS descriptionSnippet,
			bm25(tasks_fts) AS rank
		FROM tasks_fts JOIN tasks t ON t.rowid = tasks_fts.rowid JOIN items l ON l.id = t.list
		WHERE tasks_fts MATCH {:match} AND ` + where + `
		ORDER BY rank
		LIMIT {:limit}`).Bind(params).All(&rows)
	for n := range rows {
		rows[n].TitleSnippet = markSnippet(rows[n].TitleSnippet)
		rows[n].DescriptionSnippet = markSnippet(rows[n].DescriptionSnippet)
	}
	return rows, err
}

// markSnippet makes a snippet safe to show as HTML: the text is escaped, and the match markers the query put around
// hits (control characters, which cannot occur in stored text) become <mark> tags. Stored text is user input, so
// escaping here means clients can render snippets without sanitizing them.
func markSnippet(s string) string {
	s = html.EscapeString(s)
	s = strings.ReplaceAll(s, "\x01", "<mark>")
	return strings.ReplaceAll(s, "\x02", "</mark>")
}

// contentPoolFactor is how many ranked hits per wanted row the content search keeps before it joins and filters them.
const contentPoolFactor = 8

// addFolderNames fills Folders of every result with the names of the folders in its path: one lookup by primary key for all of them.
func addFolderNames(app core.App, items []ItemResult) error {
	for i := range items {
		if items[i].ThumbsJSON != "" {
			// A thumbnails value that does not parse is no picture, not an error.
			_ = json.Unmarshal([]byte(items[i].ThumbsJSON), &items[i].Thumbs)
		}
	}
	ids := map[string]bool{}
	for _, it := range items {
		for _, id := range strings.Split(it.Path, "/") {
			if id != "" {
				ids[id] = true
			}
		}
	}
	if len(ids) == 0 {
		return nil
	}
	args := make([]any, 0, len(ids))
	for id := range ids {
		args = append(args, id)
	}
	var rows []struct {
		ID   string `db:"id"`
		Name string `db:"name"`
	}
	if err := app.DB().Select("id", "name").From("items").Where(dbx.In("id", args...)).All(&rows); err != nil {
		return fmt.Errorf("name the folders of the results: %w", err)
	}
	names := make(map[string]string, len(rows))
	for _, r := range rows {
		names[r.ID] = r.Name
	}
	for i := range items {
		for _, id := range strings.Split(items[i].Path, "/") {
			if id != "" {
				items[i].Folders = append(items[i].Folders, names[id])
			}
		}
	}
	return nil
}
