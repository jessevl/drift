// @file evaluate.go
// @description Runs the arms of a smart folder with keyset pagination, merges them on (sort key, id), hydrates the winners into listing rows, and counts (capped) for the badge.
// Used by: routes.go, counts.go.
//
// Each arm selects only ids and a sort key, never `doc`. The cursor stores every arm's position, so a page is stable
// while rows are inserted concurrently: a new row sorts into the pages after the position it belongs to.
package engine

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/smart"
)

// Limits of one evaluation.
const (
	DefaultLimit = 50
	MaxLimit     = 200
	CountCap     = 1000
	// ScanTimeout is the statement timeout of a query that has no index to drive it.
	ScanTimeout = 2 * time.Second
)

// Row is one match.
type Row struct {
	Kind string          `json:"kind"` // "item" or "row" (a record of a base)
	Item *items.ListItem `json:"item,omitempty"`
	// Record is set for Kind "row": rows of bases are never items (see rows.go).
	Record *bases.SmartRow `json:"record,omitempty"`
	Why    string          `json:"why,omitempty"`
}

// Result is a page of matches.
type Result struct {
	Rows        []Row  `json:"rows"`
	NextCursor  string `json:"nextCursor"`
	Total       *int   `json:"total,omitempty"`
	TotalCapped bool   `json:"totalCapped"`
	// TotalBytes and TotalVideos describe the same capped match set as Total; set only when Context.WithSizes is.
	TotalBytes  int64  `json:"-"`
	TotalVideos int    `json:"-"`
	Plan        string `json:"plan"`
	Partial     bool   `json:"partial"`
}

type hit struct {
	id  string
	key any // nil when missing
	arm int
}

type cursor struct {
	Arms map[string]position `json:"a"`
}

func decodeCursor(s string) (cursor, error) {
	c := cursor{Arms: map[string]position{}}
	if s == "" {
		return c, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil || json.Unmarshal(raw, &c) != nil {
		return c, fmt.Errorf("invalid cursor")
	}
	if c.Arms == nil {
		c.Arms = map[string]position{}
	}
	return c, nil
}

func (c cursor) encode() string {
	raw, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(raw)
}

// Evaluate returns a page of the smart folder's matches for the viewer. withTotal adds the capped count.
func Evaluate(ctx Context, doc smart.Doc, cur string, limit int, withTotal bool) (Result, error) {
	if limit <= 0 {
		limit = DefaultLimit
	}
	if limit > MaxLimit {
		limit = MaxLimit
	}
	res := Result{Rows: []Row{}}
	if doc.ShowsRows() {
		return evaluateRows(ctx, doc, limit)
	}
	plan, err := Compile(doc, ctx)
	if err != nil {
		return res, err
	}
	res.Plan = plan.plan
	c, err := decodeCursor(cur)
	if err != nil {
		return res, err
	}

	qctx := context.Background()
	if plan.plan == PlanScan {
		var cancel context.CancelFunc
		qctx, cancel = context.WithTimeout(qctx, ScanTimeout)
		defer cancel()
	}

	// The count runs beside the page: readers do not block each other, so the first page costs the slower of the two.
	type counted struct {
		total  int
		capped bool
		bytes  int64
		videos int
		err    error
	}
	var counting chan counted
	if withTotal {
		counting = make(chan counted, 1)
		go func() {
			total, capped, bytes, videos, err := countSized(qctx, ctx, plan)
			counting <- counted{total, capped, bytes, videos, err}
		}()
	}

	// Fetch limit+1 hits per arm after its position, then merge.
	lists := make([][]hit, len(plan.arms))
	for i, a := range plan.arms {
		hits, err := fetch(qctx, ctx, plan.sort, a, c.Arms[a.name], limit+1, i)
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) || strings.Contains(err.Error(), "interrupted") {
				res.Partial = true
				continue
			}
			return res, err
		}
		lists[i] = hits
	}

	next := cursor{Arms: map[string]position{}}
	for k, v := range c.Arms {
		next.Arms[k] = v
	}
	picked := make([]hit, 0, limit)
	seen := map[string]bool{}
	heads := make([]int, len(lists))
	for len(picked) < limit {
		best := -1
		for i := range lists {
			if heads[i] >= len(lists[i]) {
				continue
			}
			if best < 0 || before(lists[i][heads[i]], lists[best][heads[best]], plan.sort) {
				best = i
			}
		}
		if best < 0 {
			break
		}
		h := lists[best][heads[best]]
		heads[best]++
		next.Arms[plan.arms[best].name] = position{Key: h.key, ID: h.id, Set: true}
		if seen[h.id] {
			continue
		}
		seen[h.id] = true
		picked = append(picked, h)
	}
	more := false
	for i := range lists {
		if heads[i] < len(lists[i]) {
			more = true
		}
	}
	if more {
		res.NextCursor = next.encode()
	}

	rows, err := hydrate(ctx, doc, picked)
	if err != nil {
		return res, err
	}
	res.Rows = rows

	if counting != nil {
		c := <-counting
		switch {
		case res.Partial:
		case c.err == nil:
			res.Total, res.TotalCapped = &c.total, c.capped
			res.TotalBytes, res.TotalVideos = c.bytes, c.videos
		case errors.Is(c.err, context.DeadlineExceeded) || strings.Contains(c.err.Error(), "interrupted"):
			res.Partial = true
		default:
			return res, c.err
		}
	}
	return res, nil
}

// before orders two hits by (key, id) in the sort direction, with missing keys last.
func before(a, b hit, s sortSpec) bool {
	if (a.key == nil) != (b.key == nil) {
		return b.key == nil
	}
	if a.key != nil {
		if c := compareKeys(a.key, b.key); c != 0 {
			if s.desc() {
				return c > 0
			}
			return c < 0
		}
	}
	if s.desc() {
		return a.id > b.id
	}
	return a.id < b.id
}

func compareKeys(a, b any) int {
	if x, ok := a.(float64); ok {
		y, _ := b.(float64)
		switch {
		case x < y:
			return -1
		case x > y:
			return 1
		}
		return 0
	}
	x, _ := a.(string)
	y, _ := b.(string)
	x, y = strings.ToLower(x), strings.ToLower(y)
	return strings.Compare(x, y)
}

func fetch(qctx context.Context, ctx Context, s sortSpec, a arm, p position, limit, index int) ([]hit, error) {
	q, params := s.selectSQL(a, p, limit)
	var rows []dbx.NullStringMap
	if err := ctx.App.DB().NewQuery(q).Bind(params).WithContext(qctx).All(&rows); err != nil {
		return nil, err
	}
	out := make([]hit, 0, len(rows))
	for _, r := range rows {
		h := hit{id: r["id"].String, arm: index}
		if sk := r["sk"]; sk.Valid {
			if s.numeric() {
				n, _ := strconv.ParseFloat(sk.String, 64)
				h.key = n
			} else {
				h.key = sk.String
			}
		}
		out = append(out, h)
	}
	return out, nil
}

// count counts the matches up to CountCap with one query over all arms; ids are deduplicated by UNION.
func count(qctx context.Context, ctx Context, plan compiled) (int, bool, error) {
	n, capped, _, _, err := countSized(qctx, ctx, plan)
	return n, capped, err
}

// countSized is count that, when ctx.WithSizes is set, also sums the size of the counted files and counts the videos
// among them (one primary-key probe per counted row, at most CountCap).
func countSized(qctx context.Context, ctx Context, plan compiled) (int, bool, int64, int, error) {
	if len(plan.arms) == 0 {
		return 0, false, 0, 0, nil
	}
	params := dbx.Params{}
	var parts []string
	for i, a := range plan.arms {
		sel := "SELECT id FROM " + a.from + " WHERE " + a.where + " LIMIT " + strconv.Itoa(CountCap)
		// Rename this arm's parameters so the arms can share one statement.
		for k, v := range a.params {
			sel = strings.ReplaceAll(sel, "{:"+k+"}", "{:a"+strconv.Itoa(i)+k+"}")
			params["a"+strconv.Itoa(i)+k] = v
		}
		parts = append(parts, "SELECT id FROM ("+sel+")")
	}
	union := "SELECT id FROM (" + strings.Join(parts, " UNION ") + ") LIMIT " + strconv.Itoa(CountCap)
	if ctx.WithSizes {
		var row struct {
			N      int   `db:"n"`
			Bytes  int64 `db:"bytes"`
			Videos int   `db:"videos"`
		}
		q := "SELECT COUNT(*) AS n, COALESCE(SUM(i.size), 0) AS bytes, COALESCE(SUM(i.mime LIKE 'video/%'), 0) AS videos FROM (" + union + ") u LEFT JOIN items i ON i.id = u.id"
		if err := ctx.App.DB().NewQuery(q).Bind(params).WithContext(qctx).One(&row); err != nil {
			return 0, false, 0, 0, err
		}
		return row.N, row.N >= CountCap, row.Bytes, row.Videos, nil
	}
	var n int
	if err := ctx.App.DB().NewQuery("SELECT COUNT(*) FROM (" + union + ")").Bind(params).WithContext(qctx).Row(&n); err != nil {
		return 0, false, 0, 0, err
	}
	return n, n >= CountCap, 0, 0, nil
}

func hydrate(ctx Context, doc smart.Doc, hits []hit) ([]Row, error) {
	itemIDs := make([]string, len(hits))
	for i, h := range hits {
		itemIDs[i] = h.id
	}
	itemRows, err := items.ListItemsByIDCompact(ctx.App.DB(), itemIDs)
	if err != nil {
		return nil, err
	}
	byItem := make(map[string]items.ListItem, len(itemRows))
	for _, r := range itemRows {
		byItem[r.ID] = r
	}
	names := smart.Names{User: func(id string) string { return "" }}
	out := make([]Row, 0, len(hits))
	for _, h := range hits {
		if it, ok := byItem[h.id]; ok {
			out = append(out, Row{Kind: "item", Item: &it, Why: smart.Why(doc, names)})
		}
	}
	return out, nil
}
