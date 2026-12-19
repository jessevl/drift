// @file routes_unassigned.go
// @description `GET /api/faces?unassigned=1`: the faces that belong to nobody yet ("Not yet named" on the People page), best quality first, then newest, in keyset pages from idx_faces_unassigned. The first page also carries the total, so the header can show a count without a second request.
// Used by: routes_faces.go (listFaces).
package faces

import (
	"drift/internal/photoscope"
	"encoding/base64"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

const (
	defaultUnassignedPage = 60
	maxUnassignedPage     = 200
)

// unassignedPageSQL is the page query; `after` adds the row-value seek (all three columns sort descending, so one
// tuple comparison is the keyset condition and the index answers it without sorting).
var unassignedPageSQL = `SELECT ` + faceColumns + `, created FROM faces
	WHERE workspace = {:ws} AND person = ''%s
	AND EXISTS (SELECT 1 FROM items WHERE items.id = faces.item AND items.deleted = '' AND ` + photoscope.Condition("items") + `)
	ORDER BY quality DESC, created DESC, id DESC LIMIT {:limit}`

type unassignedCursor struct {
	quality float64
	created string
	id      string
}

func (c unassignedCursor) encode() string {
	raw := strconv.FormatFloat(c.quality, 'g', -1, 64) + "\x00" + c.created + "\x00" + c.id
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func parseUnassignedCursor(s string) (unassignedCursor, bool) {
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return unassignedCursor{}, false
	}
	parts := strings.Split(string(raw), "\x00")
	if len(parts) != 3 {
		return unassignedCursor{}, false
	}
	q, err := strconv.ParseFloat(parts[0], 64)
	if err != nil || parts[2] == "" {
		return unassignedCursor{}, false
	}
	return unassignedCursor{q, parts[1], parts[2]}, true
}

func (s *Service) listUnassigned(e *core.RequestEvent, ws string) error {
	q := e.Request.URL.Query()
	limit := defaultUnassignedPage
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return router.NewBadRequestError("limit must be a positive number", nil)
		}
		limit = min(n, maxUnassignedPage)
	}
	params := dbx.Params{"ws": ws, "limit": limit + 1}
	seek := ""
	after := q.Get("after")
	if after != "" {
		c, ok := parseUnassignedCursor(after)
		if !ok {
			return router.NewBadRequestError("Invalid after cursor", nil)
		}
		seek = " AND (quality, created, id) < ({:q}, {:c}, {:i})"
		params["q"], params["c"], params["i"] = c.quality, c.created, c.id
	}
	var rows []struct {
		faceRow
		Created string `db:"created"`
	}
	if err := e.App.DB().NewQuery(fmt.Sprintf(unassignedPageSQL, seek)).Bind(params).All(&rows); err != nil {
		return err
	}
	next := ""
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		next = unassignedCursor{last.Quality, last.Created, last.ID}.encode()
	}
	out := make([]FaceJSON, 0, len(rows))
	for _, r := range rows {
		out = append(out, s.faceJSON(e, r.faceRow, map[string]string{}))
	}
	body := map[string]any{"faces": out, "next": next}
	if after == "" {
		var total int
		if err := e.App.DB().NewQuery(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws} AND person = ''
			AND EXISTS (SELECT 1 FROM items WHERE items.id = faces.item AND items.deleted = '' AND ` + photoscope.Condition("items") + `)`).Bind(dbx.Params{"ws": ws}).Row(&total); err != nil {
			return err
		}
		body["total"] = total
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, body)
}
