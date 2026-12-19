// @file media_summary.go
// @description GET /api/media/summary: how many photos each month holds (for the Photos scrubber and the Years and Months zoom levels), with a cover photo for the months asked for. Cached in memory per request shape and validated by a per-workspace revision, with an ETag for 304.
// Used by: browse_routes.go and the Photos view.
//
// Counts and covers come from the per-month counters of migration 022 (`media_months`), which triggers on `items`
// keep exact by deltas, so a summary reads a few rows per month however many photos there are. The cache is dropped by a revision that moves when a file of the workspace is created, changed or deleted
// (record hooks), when a background job wrote dates, thumbnails or screenshot marks (TouchListings, MediaChanged), when
// the tree changed structurally (trash, restore, move: the global Epoch) and when someone stars a photo.
package items

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MediaMonth is one month of the summary.
type MediaMonth struct {
	Month string    `json:"month"`
	Count int       `json:"count"`
	Cover *ListItem `json:"cover,omitempty"`
}

// MediaSummary is the response of the summary endpoint.
type MediaSummary struct {
	Months []MediaMonth `json:"months"`
	// Total is the number of photos and videos counted.
	Total int `json:"total"`
	// Bytes is the total size of those files (from the counters, so it is exact for the class filters; the favourites
	// and Places filters do not read the counters and leave it out).
	Bytes int64 `json:"bytes,omitempty"`
	// Videos is how many of Total are videos, so the status line needs one request, not one per class.
	Videos int `json:"videos,omitempty"`
}

var mediaRevisions sync.Map // workspace id -> *atomic.Uint64

// MediaChanged records that photos of a workspace changed (dates, marks, favourites, uploads), so cached summaries are rebuilt.
func MediaChanged(workspace string) {
	c, _ := mediaRevisions.LoadOrStore(workspace, new(atomic.Uint64))
	c.(*atomic.Uint64).Add(1)
}

func mediaRevision(workspace string) uint64 {
	if c, ok := mediaRevisions.Load(workspace); ok {
		return c.(*atomic.Uint64).Load()
	}
	return 0
}

// registerMediaRevision bumps the revision on every write of a file record.
func registerMediaRevision(app core.App) {
	touch := func(e *core.RecordEvent) error {
		if e.Record.GetString("type") == "file" {
			MediaChanged(e.Record.GetString("workspace"))
		}
		return e.Next()
	}
	app.OnRecordAfterCreateSuccess("items").BindFunc(touch)
	app.OnRecordAfterUpdateSuccess("items").BindFunc(touch)
	app.OnRecordAfterDeleteSuccess("items").BindFunc(touch)
}

const maxSummaryCacheEntries = 256

type cachedSummary struct {
	etag string
	body []byte
}

var summaryCache = struct {
	sync.Mutex
	byKey map[string]cachedSummary
}{byKey: map[string]cachedSummary{}}

// SummaryETag is the validator of a summary request: the request and the state of the workspace's media.
func SummaryETag(q MediaQuery, months []string) string {
	user := ""
	if q.Starred {
		user = q.User
	}
	parts := []string{q.Workspace, q.Kind, user, fmt.Sprint(q.Starred, q.Screenshot, q.Places, q.NoLocation), q.Person, q.Q, strings.Join(pictureMatchesOf(q), ","), strings.Join(months, ","),
		bootNonce, fmt.Sprint(mediaRevision(q.Workspace), Epoch())}
	sum := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return `"` + hex.EncodeToString(sum[:12]) + `"`
}

// CachedSummary returns the JSON body of the summary, computing it when the cache has no current copy.
func CachedSummary(app core.App, q MediaQuery, months []string) (body []byte, etag string, err error) {
	etag = SummaryETag(q, months)
	key := strings.TrimSuffix(etag, `"`)
	summaryCache.Lock()
	hit, ok := summaryCache.byKey[key]
	summaryCache.Unlock()
	if ok && hit.etag == etag {
		return hit.body, etag, nil
	}
	s, err := BuildMediaSummary(app, q, months)
	if err != nil {
		return nil, "", err
	}
	body, err = json.Marshal(s)
	if err != nil {
		return nil, "", err
	}
	summaryCache.Lock()
	if len(summaryCache.byKey) >= maxSummaryCacheEntries {
		summaryCache.byKey = map[string]cachedSummary{}
	}
	summaryCache.byKey[key] = cachedSummary{etag, body}
	summaryCache.Unlock()
	return body, etag, nil
}

// BuildMediaSummary lists the months of the filtered timeline, newest first, and attaches covers for `coverMonths`.
// Without the favourites filter it only reads `media_months` (migration 022), a few rows per month kept by triggers;
// favourites are per user, few, and still read from the user's starred rows.
func BuildMediaSummary(app core.App, q MediaQuery, coverMonths []string) (*MediaSummary, error) {
	where, params, err := mediaWhere(q)
	if err != nil {
		return nil, err
	}
	s := &MediaSummary{Months: []MediaMonth{}}
	wanted := map[string]bool{}
	for _, m := range coverMonths {
		wanted[m] = true
	}
	if q.Places {
		return s, fillMonthsOfPlaces(app, q, s, wanted)
	}
	if q.NoLocation {
		return s, fillMonthsWithoutLocation(app, q, s, wanted)
	}
	if !q.Starred && q.Q == "" {
		return s, fillMonthsFromCounters(app, q, s, wanted)
	}
	// Favourites and searches are counted from the rows themselves (the monthly counters know neither).
	extra := ""
	if q.Starred {
		params["suser"] = q.User
		extra = " AND id IN (SELECT item FROM user_item_state WHERE user = {:suser} AND starred = 1)"
	}
	var rows []struct {
		Month string `db:"month"`
		N     int    `db:"n"`
	}
	if err := app.DB().NewQuery("SELECT substr(takenLocal, 1, 7) AS month, COUNT(*) AS n FROM items WHERE " + where +
		extra + " GROUP BY month ORDER BY month DESC").Bind(params).All(&rows); err != nil {
		return nil, err
	}
	for _, r := range rows {
		s.Months = append(s.Months, MediaMonth{Month: r.Month, Count: r.N})
		s.Total += r.N
	}
	for i := range s.Months {
		m := s.Months[i].Month
		if !wanted[m] {
			continue
		}
		cq := q
		cq.At, cq.Limit, cq.Cursor, cq.Dir = m, "1", "", ""
		page, err := ListMediaQuery(app, cq)
		if err != nil {
			return nil, err
		}
		if len(page.Items) == 1 && strings.HasPrefix(page.Items[0].TakenLocal, m) {
			c := page.Items[0]
			s.Months[i].Cover = &c
		}
	}
	return s, nil
}

// fillMonthsFromCounters reads the months of the query's classes from media_months. "All" is the photo and video
// classes together (a month's cover is then the newer of the two covers).
func fillMonthsFromCounters(app core.App, q MediaQuery, s *MediaSummary, wanted map[string]bool) error {
	classes := []string{"photo", "video"}
	switch {
	case q.Screenshot:
		classes = []string{"screen"}
	case q.Kind == "photo":
		classes = []string{"photo"}
	case q.Kind == "video":
		classes = []string{"video"}
	}
	in, params := inClause("cls", classes)
	params["ws"] = q.Workspace
	var rows []struct {
		Month string `db:"month"`
		Cls   string `db:"cls"`
		N     int    `db:"n"`
		Bytes int64  `db:"bytes"`
		Cover string `db:"cover"`
	}
	if err := app.DB().NewQuery("SELECT month, cls, n, bytes, cover FROM media_months WHERE workspace = {:ws} AND " + in +
		" ORDER BY month DESC, coverKey DESC, cover DESC").Bind(params).All(&rows); err != nil {
		return err
	}
	var coverIDs []string
	for _, r := range rows {
		last := len(s.Months) - 1
		if last >= 0 && s.Months[last].Month == r.Month {
			s.Months[last].Count += r.N // rows of one month come newest cover first, so the first cover stays
		} else {
			s.Months = append(s.Months, MediaMonth{Month: r.Month, Count: r.N})
			if wanted[r.Month] {
				coverIDs = append(coverIDs, r.Cover)
			}
		}
		s.Total += r.N
		s.Bytes += r.Bytes
		if r.Cls == "video" {
			s.Videos += r.N
		}
	}
	covers, err := listItemsByIDShaped(app.DB(), coverIDs, ShapeTiles)
	if err != nil {
		return err
	}
	byID := make(map[string]ListItem, len(covers))
	for _, c := range covers {
		byID[c.ID] = c
	}
	// The covers were gathered in month order, so walk both lists together.
	next := 0
	for i := range s.Months {
		if !wanted[s.Months[i].Month] {
			continue
		}
		if c, ok := byID[coverIDs[next]]; ok {
			s.Months[i].Cover = &c
		}
		next++
	}
	return nil
}

// summaryMonths validates the `months` query value (YYYY-MM, comma separated).
func summaryMonths(raw string) ([]string, error) {
	if raw == "" {
		return nil, nil
	}
	months := strings.Split(raw, ",")
	if len(months) > 200 {
		return nil, errInvalid("too many months")
	}
	for _, m := range months {
		if len(m) != 7 || m[4] != '-' {
			return nil, errInvalid("months must be YYYY-MM, comma separated")
		}
	}
	return months, nil
}
