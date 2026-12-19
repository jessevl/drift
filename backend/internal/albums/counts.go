// @file counts.go
// @description GET /api/albums/counts: for each album its photo count, total bytes and number of videos (capped like the count), and its cover as a tile, in one call for the albums list.
// Used by: albums.go (RegisterRoutes).
//
// Nothing is stored: a manual album's figures come from one walk of its members joined to their items, a smart album's
// from the engine's capped match set (SmartCountCap), so there is nothing to keep consistent when photos change,
// are trashed or are edited. The size is the current version's bytes, the same measure as the Photos status line.
package albums

import (
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/albumdoc"
	"drift/internal/items"
	"drift/internal/smart/engine"
	"drift/internal/workspaces"
)

type countValue struct {
	Count  int  `json:"count"`
	Capped bool `json:"capped"`
	// Bytes is the size of the current versions of the counted photos and Videos how many of them are videos, over the
	// same (capped) set as Count: on a capped album they are lower bounds.
	Bytes  int64 `json:"bytes"`
	Videos int   `json:"videos"`
	// Cover is the album's cover photo as a tile (the chosen one, else the first of a manual album).
	Cover *items.ListItem `json:"cover,omitempty"`
}

// manualStats counts the live members of a manual album, capped at ManualCountCap, with their bytes and videos: one
// ordered walk of the album's members on idx_album_items_unique joined to their items by primary key. The window
// numbers the rows so the (cap+1)th, which only proves the album is bigger, stays out of the sums.
func manualStats(app core.App, albumID string) (countValue, error) {
	var row struct {
		N      int   `db:"n"`
		Bytes  int64 `db:"bytes"`
		Videos int   `db:"videos"`
	}
	err := app.DB().NewQuery(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN rn <= {:cap} THEN size END), 0) AS bytes,
			COALESCE(SUM(CASE WHEN rn <= {:cap} THEN video END), 0) AS videos
		FROM (SELECT i.size AS size, i.mime LIKE 'video/%' AS video, ROW_NUMBER() OVER (ORDER BY a.item) AS rn
			FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album} AND i.deleted = '' ORDER BY a.item LIMIT {:limit})`).
		Bind(dbx.Params{"album": albumID, "cap": ManualCountCap, "limit": ManualCountCap + 1}).One(&row)
	if err != nil {
		return countValue{}, err
	}
	if row.N > ManualCountCap {
		return countValue{Count: ManualCountCap, Capped: true, Bytes: row.Bytes, Videos: row.Videos}, nil
	}
	return countValue{Count: row.N, Bytes: row.Bytes, Videos: row.Videos}, nil
}

func counts(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	ws := q.Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	var rows []struct {
		ID  string `db:"id"`
		Doc string `db:"doc"`
	}
	query := "SELECT id, COALESCE(doc, '') AS doc FROM items WHERE workspace = {:ws} AND type = 'album' AND deleted = ''"
	params := dbx.Params{"ws": ws}
	if raw := q.Get("ids"); raw != "" {
		ids := uniqueIDs(strings.Split(raw, ","))
		if len(ids) > 200 {
			return e.BadRequestError("At most 200 albums per request", nil)
		}
		in, p := inClause("c", ids)
		query += " AND id IN " + in
		for k, v := range p {
			params[k] = v
		}
	}
	if err := e.App.DB().NewQuery(query + " LIMIT 200").Bind(params).All(&rows); err != nil {
		return err
	}
	out := make(map[string]countValue, len(rows))
	covers := map[string]string{} // album -> cover photo id
	sctx := engine.NewContext(e.App, ws, e.Auth.Id, time.Now())
	sctx.WithSizes = true
	for _, r := range rows {
		doc, err := albumdoc.Parse([]byte(r.Doc))
		if err != nil {
			continue
		}
		if doc.Cover != "" {
			covers[r.ID] = doc.Cover
		}
		if doc.Kind == albumdoc.KindManual {
			v, err := manualStats(e.App, r.ID)
			if err != nil {
				return err
			}
			out[r.ID] = v
			if doc.Cover == "" && v.Count > 0 {
				var first string
				if err := e.App.DB().NewQuery("SELECT a.item FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album} AND i.deleted = '' ORDER BY a.`order`, a.item LIMIT 1").
					Bind(dbx.Params{"album": r.ID}).Row(&first); err == nil {
					covers[r.ID] = first
				}
			}
			continue
		}
		rules, err := doc.SmartDoc()
		if err != nil {
			continue
		}
		res, err := engine.Evaluate(sctx, rules, "", 1, true)
		if err != nil || res.Total == nil {
			continue
		}
		out[r.ID] = countValue{Count: min(*res.Total, SmartCountCap), Capped: res.TotalCapped, Bytes: res.TotalBytes, Videos: res.TotalVideos}
		if doc.Cover == "" && len(res.Rows) > 0 && res.Rows[0].Item != nil {
			covers[r.ID] = res.Rows[0].Item.ID // a smart album with no chosen cover shows its first match
		}
	}
	// Covers come back as tiles in one query, so the albums page needs no request per album.
	var ids []string
	for _, id := range covers {
		ids = append(ids, id)
	}
	tiles, err := items.TilesByID(e.App, ids)
	if err != nil {
		return err
	}
	byID := make(map[string]items.ListItem, len(tiles))
	for _, t := range tiles {
		byID[t.ID] = t
	}
	for album, cover := range covers {
		if t, ok := byID[cover]; ok {
			v := out[album]
			v.Cover = &t
			out[album] = v
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"counts": out})
}

// manualCount counts the live members of a manual album, capped at ManualCountCap (the edit endpoint's reply needs no sizes).
func manualCount(app core.App, albumID string) (int, bool, error) {
	var n int
	err := app.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album} AND i.deleted = '' LIMIT {:cap})").
		Bind(dbx.Params{"album": albumID, "cap": ManualCountCap + 1}).Row(&n)
	if err != nil {
		return 0, false, err
	}
	if n > ManualCountCap {
		return ManualCountCap, true, nil
	}
	return n, false, nil
}
