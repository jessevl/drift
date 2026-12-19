// @file listing.go
// @description Folder listing with position-based pagination, and the listing row shape shared by the item endpoints.
// Used by: GET /api/folders/{id|root}/children and the responses of the move, copy, restore and promote endpoints.
// Filters, view shapes and the page-folder rule are in listing_filter.go; the validator (ETag) in listing_etag.go.
//
// Query shapes are the ones asserted by migrations/plans_test.go: folders and other items are read in two phases
// (`(type = 'folder' AND index = ”) = 1`, then `= 0`; page folders count as files) so name order uses idx_items_list_name, and the cursor is a keyset
// `(sort key, id) > (?, ?)` instead of an OFFSET. doc and docText are never selected.
package items

import (
	"encoding/base64"
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/namekey"
	"drift/internal/types"
)

// Listing limits.
const (
	DefaultListLimit = 200
	MaxListLimit     = 500
)

// jsonText is a JSON column read as text; an empty column is JSON null.
type jsonText string

func (j jsonText) MarshalJSON() ([]byte, error) {
	if strings.TrimSpace(string(j)) == "" {
		return []byte("null"), nil
	}
	return []byte(j), nil
}

// ListItem is an item as listings and endpoint responses show it: everything except the document and its text.
type ListItem struct {
	ID                string   `db:"id" json:"id"`
	Workspace         string   `db:"workspace" json:"workspace"`
	Created           string   `db:"created" json:"created"`
	Updated           string   `db:"updated" json:"updated"`
	CreatedBy         string   `db:"createdBy" json:"createdBy"`
	UpdatedBy         string   `db:"updatedBy" json:"updatedBy"`
	LastEditedBy      string   `db:"lastEditedBy" json:"lastEditedBy"`
	Type              string   `db:"type" json:"type"`
	Parent            string   `db:"parent" json:"parent"`
	Name              string   `db:"name" json:"name"`
	Path              string   `db:"path" json:"path"`
	Order             float64  `db:"order" json:"order"`
	Icon              string   `db:"icon" json:"icon"`
	Color             string   `db:"color" json:"color"`
	Cover             jsonText `db:"cover" json:"cover"`
	Tags              jsonText `db:"tags" json:"tags"`
	Excerpt           string   `db:"excerpt" json:"excerpt"`
	PreviewStructured jsonText `db:"previewStructured" json:"previewStructured"`
	Index             string   `db:"index" json:"index"`
	Size              float64  `db:"size" json:"size"`
	Mime              string   `db:"mime" json:"mime"`
	CurrentVersion    string   `db:"currentVersion" json:"currentVersion"`
	Meta              jsonText `db:"meta" json:"meta"`
	TakenAt           string   `db:"takenAt" json:"takenAt"`
	// TakenLocal is the local capture time (takenAt plus the offset where it was taken); every shape selects it, so a photo reads the same time wherever it is opened from.
	TakenLocal string `db:"takenLocal" json:"takenLocal,omitempty"`
	// MediaGroup is `live:<id>` or `burst:<id>` for a member of a live photo or burst; GroupCount is how many live
	// members the group has (a burst tile shows it). Only the tile shape selects them.
	MediaGroup string `db:"mediaGroup" json:"mediaGroup,omitempty"`
	GroupCount int    `db:"groupCount" json:"groupCount,omitempty"`
	// TimelineHidden marks a member the timeline folds away (a live photo's video, a burst frame behind the cover).
	TimelineHidden bool     `db:"timelineHidden" json:"timelineHidden,omitempty"`
	ThumbHash      string   `db:"thumbHash" json:"thumbHash"`
	Thumbs         jsonText `db:"thumbs" json:"thumbs"`
	URL            string   `db:"url" json:"url"`
	NativeCount    float64  `db:"nativeCount" json:"nativeCount"`
	LazyCount      float64  `db:"lazyCount" json:"lazyCount"`
	ChildCount     float64  `db:"childCount" json:"childCount"`
	Hidden         bool     `db:"hidden" json:"hidden"`
	System         string   `db:"system" json:"system"`
	DailyNoteDate  string   `db:"dailyNoteDate" json:"dailyNoteDate"`
}

// listColumns is the select list for ListItem. `order` and `index` are SQL keywords.
// JSON columns are NULL until first written, so they are coalesced to ” (which marshals as null).
const listColumns = "id, workspace, created, updated, createdBy, updatedBy, COALESCE(lastEditedBy, '') AS lastEditedBy, type, parent, name, path, `order`, icon, color, " +
	"COALESCE(cover, '') AS cover, COALESCE(tags, '') AS tags, excerpt, COALESCE(previewStructured, '') AS previewStructured, " +
	"`index`, size, mime, currentVersion, COALESCE(meta, '') AS meta, takenAt, thumbHash, COALESCE(thumbs, '') AS thumbs, url, " +
	"nativeCount, lazyCount, childCount, hidden, system, dailyNoteDate, COALESCE(takenLocal, '') AS takenLocal"

// groupColumns are the tile shape's live-photo and burst columns. The count is a seek on idx_items_group, and only for
// the few rows that belong to a group.
const groupColumns = "mediaGroup, timelineHidden, CASE WHEN mediaGroup = '' THEN 0 ELSE (SELECT COUNT(*) FROM items g WHERE g.workspace = items.workspace AND g.mediaGroup = items.mediaGroup AND g.mediaGroup != '' AND g.deleted = '') END AS groupCount"

// listColumnsFor is the select list of a view shape: the columns a view does not show are selected as empty values, so
// the row keeps its shape and the database does not read them.
func listColumnsFor(shape string) string {
	switch shape {
	case ShapeCompact:
		return "id, workspace, created, updated, createdBy, updatedBy, COALESCE(lastEditedBy, '') AS lastEditedBy, type, parent, name, path, `order`, icon, color, " +
			"'' AS cover, COALESCE(tags, '') AS tags, '' AS excerpt, '' AS previewStructured, " +
			"`index`, size, mime, currentVersion, '' AS meta, takenAt, '' AS thumbHash, '' AS thumbs, url, " +
			"nativeCount, lazyCount, childCount, hidden, system, dailyNoteDate, COALESCE(takenLocal, '') AS takenLocal"
	case ShapeTiles:
		return "id, workspace, created, updated, createdBy, updatedBy, COALESCE(lastEditedBy, '') AS lastEditedBy, type, parent, name, path, `order`, icon, color, " +
			"'' AS cover, COALESCE(tags, '') AS tags, '' AS excerpt, '' AS previewStructured, " +
			"`index`, size, mime, currentVersion, COALESCE(meta, '') AS meta, takenAt, thumbHash, COALESCE(thumbs, '') AS thumbs, url, " +
			"nativeCount, lazyCount, childCount, hidden, system, dailyNoteDate, COALESCE(takenLocal, '') AS takenLocal, " + groupColumns
	}
	return listColumns
}

// listItemsByID returns the items with the given ids in that order. Missing ids are skipped.
func listItemsByID(db dbx.Builder, ids []string) ([]ListItem, error) {
	return listItemsByIDShaped(db, ids, ShapeFull)
}

// ListItemsByIDCompact returns the compact listing rows of the items, in the order of ids; missing ids are skipped.
// Smart-folder results use it to turn matched ids into rows.
func ListItemsByIDCompact(db dbx.Builder, ids []string) ([]ListItem, error) {
	return listItemsByIDShaped(db, ids, ShapeCompact)
}

// listItemsByIDShaped is listItemsByID with the columns of a view shape.
func listItemsByIDShaped(db dbx.Builder, ids []string, shape string) ([]ListItem, error) {
	if len(ids) == 0 {
		return []ListItem{}, nil
	}
	in, params := inClause("id", ids)
	var rows []ListItem
	if err := db.NewQuery("SELECT " + listColumnsFor(shape) + " FROM items WHERE " + in).Bind(params).All(&rows); err != nil {
		return nil, err
	}
	byID := make(map[string]ListItem, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	out := make([]ListItem, 0, len(ids))
	for _, id := range ids {
		if r, ok := byID[id]; ok {
			out = append(out, r)
		}
	}
	return out, nil
}

// ListParams are the validated parameters of a folder listing.
type ListParams struct {
	Workspace string
	Parent    string // folder id, or "" for the workspace root
	Sort      string // "name", "updated", "created", "kind" or "size"
	Desc      bool
	// Mixed lists folders among the files in sort order instead of first (the Folders first switch off).
	Mixed  bool
	Cursor string
	Limit  int
	// Types selects listed types (see listing_filter.go); Filters narrows further. Shape picks the columns.
	Types   []string
	Filters ListFilters
	Shape   string
}

// ListPage is one page of a listing.
type ListPage struct {
	Items      []ListItem `json:"items"`
	NextCursor *string    `json:"nextCursor"`
}

// cursorData is the decoded cursor: the phase (name sort only), the last row's sort key and its id.
type cursorData struct {
	Phase int    `json:"p"`
	Key   string `json:"k"`
	Key2  string `json:"k2,omitempty"` // the name after the type, in the kind sort
	ID    string `json:"i"`
}

func encodeCursor(c cursorData) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeCursor(s string) (*cursorData, error) {
	if s == "" {
		return nil, nil
	}
	b, err := base64.RawURLEncoding.DecodeString(s)
	var c cursorData
	if err != nil || json.Unmarshal(b, &c) != nil || c.ID == "" || c.Phase < 0 || c.Phase > 1 {
		return nil, errInvalid("Invalid cursor")
	}
	return &c, nil
}

// ParseListParams validates the query values of a listing request.
func ParseListParams(q url.Values) (ListParams, error) {
	p := ListParams{Sort: q.Get("sort"), Cursor: q.Get("cursor"), Limit: DefaultListLimit}
	if p.Sort == "" {
		p.Sort = "name"
	}
	switch p.Sort {
	case "name", "updated", "created", "kind", "size":
	default:
		return p, errInvalid("sort must be name, updated, created, kind or size")
	}
	switch q.Get("folders") {
	case "", "first":
	case "mixed":
		p.Mixed = true
	default:
		return p, errInvalid("folders must be first or mixed")
	}
	switch q.Get("dir") {
	case "", "asc":
	case "desc":
		p.Desc = true
	default:
		return p, errInvalid("dir must be asc or desc")
	}
	if limit := q.Get("limit"); limit != "" {
		n, err := strconv.Atoi(limit)
		if err != nil || n < 1 {
			return p, errInvalid("limit must be a positive number")
		}
		p.Limit = min(n, MaxListLimit)
	}
	for _, t := range splitCSV(q.Get("types")) {
		if _, ok := types.ByType(t); !ok {
			return p, errInvalid("Unknown type %q", t)
		}
		p.Types = append(p.Types, t)
	}
	shape, ok := shapeOfView(q.Get("view"))
	if !ok {
		return p, errInvalid("view must be table, list, grid, cards or board")
	}
	p.Shape = shape
	var err error
	if p.Filters, err = parseFilters(q, now()); err != nil {
		return p, err
	}
	return p, nil
}

// ListChildren returns one page of the live, visible children of a folder.
func ListChildren(app core.App, p ListParams) (*ListPage, error) {
	cur, err := decodeCursor(p.Cursor)
	if err != nil {
		return nil, err
	}

	var rows []ListItem
	want := p.Limit + 1 // one extra row tells whether another page exists
	if p.Mixed {
		if rows, err = mixedRows(app, p, cur, want); err != nil {
			return nil, err
		}
	}
	// Folders first in every sort, then everything else; each phase is one index range scan.
	for phase := 0; phase <= 1 && len(rows) < want && !p.Mixed; phase++ {
		if cur != nil && phase < cur.Phase {
			continue
		}
		if phase == 0 && !selectsFolders(p.Types) || phase == 1 && !selectsNonFolders(p.Types) {
			continue
		}
		var after *cursorData
		if cur != nil && cur.Phase == phase {
			after = cur
		}
		got, err := queryPhase(app, p, phase, after, want-len(rows))
		if err != nil {
			return nil, err
		}
		rows = append(rows, got...)
	}

	page := &ListPage{Items: rows}
	if len(rows) > p.Limit {
		page.Items = rows[:p.Limit]
		last := page.Items[p.Limit-1]
		phase := phaseOf(p, last)
		if p.Mixed {
			phase = 0 // one sequence: the cursor is only the last row's key
		}
		k1, k2 := sortKeys(p.Sort, last)
		next := encodeCursor(cursorData{Phase: phase, Key: k1, Key2: k2, ID: last.ID})
		page.NextCursor = &next
	}
	if page.Items == nil {
		page.Items = []ListItem{}
	}
	return page, nil
}

func phaseOf(p ListParams, it ListItem) int {
	if it.Type != types.TypeFolder || it.Index != "" { // page folders list among the files
		return 1
	}
	return 0
}

// sortKeys is the cursor key of a row: the sort column and, for the kind sort, the name that orders within a kind.
func sortKeys(sortBy string, it ListItem) (string, string) {
	switch sortBy {
	case "updated":
		return it.Updated, ""
	case "created":
		return it.Created, ""
	case "size":
		return strconv.FormatFloat(it.Size, 'f', -1, 64), ""
	case "kind":
		return it.Type, namekey.Natural(it.Name)
	}
	return namekey.Natural(it.Name), ""
}

// compareRows orders two rows as the SQL ORDER BY does (ascending); ties break on the id.
func compareRows(sortBy string, a, b ListItem) int {
	switch sortBy {
	case "updated":
		if c := strings.Compare(a.Updated, b.Updated); c != 0 {
			return c
		}
	case "created":
		if c := strings.Compare(a.Created, b.Created); c != 0 {
			return c
		}
	case "size":
		if a.Size != b.Size {
			if a.Size < b.Size {
				return -1
			}
			return 1
		}
	case "kind":
		if c := strings.Compare(a.Type, b.Type); c != 0 {
			return c
		}
		if c := strings.Compare(namekey.Natural(a.Name), namekey.Natural(b.Name)); c != 0 {
			return c
		}
	default:
		if c := strings.Compare(namekey.Natural(a.Name), namekey.Natural(b.Name)); c != 0 {
			return c
		}
	}
	return strings.Compare(a.ID, b.ID)
}

// mixedRows lists folders among the other items: both phases are read with the same cursor, each from its own index,
// and merged in the sort order, so the switch needs no extra index.
func mixedRows(app core.App, p ListParams, cur *cursorData, want int) ([]ListItem, error) {
	var lists [2][]ListItem
	for phase := 0; phase <= 1; phase++ {
		if phase == 0 && !selectsFolders(p.Types) || phase == 1 && !selectsNonFolders(p.Types) {
			continue
		}
		got, err := queryPhase(app, p, phase, cur, want)
		if err != nil {
			return nil, err
		}
		lists[phase] = got
	}
	out := make([]ListItem, 0, want)
	i, j := 0, 0
	for len(out) < want && (i < len(lists[0]) || j < len(lists[1])) {
		takeFolder := j >= len(lists[1]) || i < len(lists[0]) && (compareRows(p.Sort, lists[0][i], lists[1][j]) < 0) != p.Desc
		if takeFolder {
			out = append(out, lists[0][i])
			i++
		} else {
			out = append(out, lists[1][j])
			j++
		}
	}
	return out, nil
}

func contains(list []string, v string) bool {
	for _, s := range list {
		if s == v {
			return true
		}
	}
	return false
}

func direction(desc bool) (cmp, order string) {
	if desc {
		return "<", "DESC"
	}
	return ">", "ASC"
}

// whereOf builds the conditions shared by every listing query: the folder, live and visible rows, the type selection
// and the filters. queryPhase adds the phase (folders, then everything else).
func whereOf(p ListParams) (string, dbx.Params) {
	b := &clauseBuilder{params: dbx.Params{"ws": p.Workspace, "parent": p.Parent}}
	where := "workspace = {:ws} AND parent = {:parent} AND deleted = '' AND hidden = 0"
	if c := typeWhere(b, p.Types); c != "" {
		where += " AND " + c
	}
	if c := p.Filters.where(b); c != "" {
		where += " AND " + c
	}
	return where, b.params
}

func shapeOf(p ListParams) string {
	if p.Shape == "" {
		return ShapeFull
	}
	return p.Shape
}

// queryPhase reads folders (phase 0) or other items (phase 1) in the sort order.
func queryPhase(app core.App, p ListParams, phase int, after *cursorData, limit int) ([]ListItem, error) {
	cmp, order := direction(p.Desc)
	where, params := whereOf(p)
	params["isFolder"], params["limit"] = 1-phase, limit
	where += " AND (type = 'folder' AND `index` = '') = {:isFolder}"
	cols := []string{"nameSort"} // p.Sort is validated
	switch p.Sort {
	case "updated", "created", "size":
		cols = []string{p.Sort}
	case "kind":
		cols = []string{"type", "nameSort"}
	}
	if after != nil {
		keys := []string{"{:key}", "{:key2}"}[:len(cols)]
		where += " AND (" + strings.Join(cols, ", ") + ", id) " + cmp + " (" + strings.Join(keys, ", ") + ", {:after})"
		if p.Sort == "size" {
			n, err := strconv.ParseFloat(after.Key, 64)
			if err != nil {
				return nil, errInvalid("Invalid cursor")
			}
			params["key"] = n
		} else {
			params["key"] = after.Key
		}
		if p.Sort == "kind" {
			params["key2"] = after.Key2
		}
		params["after"] = after.ID
	}
	orderBy := strings.Join(cols, " "+order+", ") + " " + order
	var rows []ListItem
	err := app.DB().NewQuery("SELECT " + listColumnsFor(shapeOf(p)) + " FROM items WHERE " + where +
		" ORDER BY " + orderBy + ", id " + order + " LIMIT {:limit}").Bind(params).All(&rows)
	return rows, err
}
