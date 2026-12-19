// @file rules.go
// @description What a memory is: a small rule document (a capture-time range, an optional bounding box, screenshots out) evaluated against the media index, so a memory stores no list of photos. Counting, paging and loading of a rule's photos.
// Used by: the generators, the memories endpoints.
//
// Rules resemble a smart folder's `SmartDoc`: the fields map one to one onto `taken between`, `place near` (the box) and `not screenshot`, so converting a memory to a smart album is a
// translation of this struct. All times are the local capture time (`takenLocal`: the photographer's wall clock, labelled UTC).
package memories

import (
	"drift/internal/photoscope"
	"fmt"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/places"
)

// Kinds of memory.
const (
	KindOnThisDay  = "on-this-day"
	KindTrip       = "trip"
	KindHighlights = "highlights"
)

// DBTime is the layout of date fields in the database.
const DBTime = "2006-01-02 15:04:05.000Z"

// Rules describes the photos of a memory.
type Rules struct {
	Version int `json:"version"`
	// From (inclusive) and To (exclusive) bound the local capture time `takenLocal`, in DBTime.
	From string `json:"from"`
	To   string `json:"to"`
	// Near keeps geotagged photos inside the box (trips).
	Near          *places.Box `json:"near,omitempty"`
	NoScreenshots bool        `json:"noScreenshots"`
	// Order is "taken" (oldest first) or "highlights" (the deterministic story selection).
	Order string `json:"order"`
	// Day is the MM-DD an On this day memory belongs to; it stops being shown when the day has passed.
	Day string `json:"day,omitempty"`
}

// photo is the little the generators need of a media item.
type photo struct {
	ID        string
	TakenAt   string
	ThumbHash string
	Video     bool
	Lat, Lon  float64
}

const notScreenshot = "COALESCE(json_extract(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.screenshot'), 0) != 1"

// mediaBase repeats the condition of idx_items_media_local verbatim so the partial index is usable.
var mediaBase = "workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0 AND timelineHidden = 0 AND " + photoscope.Condition("items")

// where builds the WHERE of a rule's query and its parameters.
func (r Rules) where(workspace string) (string, dbx.Params) {
	w := mediaBase + " AND takenLocal >= {:from} AND takenLocal < {:to}"
	p := dbx.Params{"ws": workspace, "from": r.From, "to": r.To}
	if r.Near != nil {
		w += " AND (lat != 0 OR lon != 0) AND lat BETWEEN {:minLat} AND {:maxLat} AND " + r.Near.LonCondition("lon")
		p["minLat"], p["maxLat"] = r.Near.MinLat, r.Near.MaxLat
		r.Near.BindLon(p)
	}
	if r.NoScreenshots {
		w += " AND " + notScreenshot
	}
	return w, p
}

// Count is how many photos the rules match.
func (r Rules) Count(app core.App, workspace string) (int, error) {
	w, p := r.where(workspace)
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE " + w).Bind(p).Row(&n); err != nil {
		return 0, fmt.Errorf("count memory photos: %w", err)
	}
	return n, nil
}

// Photos loads every matching photo, oldest first (ties by id).
func (r Rules) Photos(app core.App, workspace string) ([]photo, error) {
	w, p := r.where(workspace)
	var rows []struct {
		ID        string  `db:"id"`
		TakenAt   string  `db:"takenAt"`
		ThumbHash string  `db:"thumbHash"`
		Mime      string  `db:"mime"`
		Lat       float64 `db:"lat"`
		Lon       float64 `db:"lon"`
	}
	if err := app.DB().NewQuery("SELECT id, takenLocal AS takenAt, thumbHash, mime, lat, lon FROM items WHERE " + w + " ORDER BY takenLocal, id").Bind(p).All(&rows); err != nil {
		return nil, fmt.Errorf("load memory photos: %w", err)
	}
	out := make([]photo, len(rows))
	for i, r := range rows {
		out[i] = photo{ID: r.ID, TakenAt: r.TakenAt, ThumbHash: r.ThumbHash, Video: len(r.Mime) > 6 && r.Mime[:6] == "video/", Lat: r.Lat, Lon: r.Lon}
	}
	return out, nil
}

// Page returns up to limit ids after the cursor position (takenLocal, id), oldest first.
func (r Rules) Page(app core.App, workspace, afterTaken, afterID string, limit int) ([]string, error) {
	w, p := r.where(workspace)
	if afterID != "" {
		w += " AND (takenLocal, id) > ({:afterTaken}, {:afterID})"
		p["afterTaken"], p["afterID"] = afterTaken, afterID
	}
	p["limit"] = limit
	var ids []string
	if err := app.DB().NewQuery("SELECT id FROM items WHERE " + w + " ORDER BY takenLocal, id LIMIT {:limit}").Bind(p).Column(&ids); err != nil {
		return nil, fmt.Errorf("page memory photos: %w", err)
	}
	return ids, nil
}

func dbTime(t time.Time) string { return t.UTC().Format(DBTime) }

func parseTime(s string) (time.Time, bool) {
	t, err := time.Parse(DBTime, s)
	return t, err == nil
}
