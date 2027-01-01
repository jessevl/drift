// @file routes_people.go
// @description The people endpoints: the list (named, suggested, hidden), one person with "Often with", rename, hide, change cover, merge, remove, and the review queue of uncertain matches.
// Used by: routes.go (registration).
package faces

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/photoscope"
)

// scopedCount counts a person's faces on photos that Photos shows (the Photos folders); the stored faceCount is
// the workspace-wide counter and only serves the checks that do not list photos. The photoscope condition is a literal.
var scopedCount = `(SELECT COUNT(*) FROM faces f JOIN items i ON i.id = f.item WHERE f.workspace = p.workspace AND f.person = p.id
	AND i.deleted = '' AND ` + photoscope.Condition("i") + `)`

// personSelect reads people with a cover even when the stored one is gone (a purged photo clears it). Its faceCount is the in-scope count.
var personSelect = `SELECT id, workspace, name, hidden, faceCount, NULL AS centre, coverFace FROM (
	SELECT p.id AS id, p.workspace AS workspace, p.name AS name, p.hidden AS hidden, p.nameKey AS nameKey, ` + scopedCount + ` AS faceCount,
	COALESCE(NULLIF(p.coverFace, ''), (SELECT f.id FROM faces f WHERE f.workspace = p.workspace AND f.person = p.id ORDER BY f.manual, f.quality DESC LIMIT 1), '') AS coverFace
	FROM people p)`

func (s *Service) people(e *core.RequestEvent, where string, params dbx.Params, limit int) ([]PersonJSON, error) {
	var rows []personRow
	params["limit"] = limit
	if err := e.App.DB().NewQuery(personSelect + " WHERE " + where + " ORDER BY faceCount DESC, id LIMIT {:limit}").Bind(params).All(&rows); err != nil {
		return nil, err
	}
	out := make([]PersonJSON, 0, len(rows))
	for _, p := range rows {
		out = append(out, s.personJSON(e, p))
	}
	return out, nil
}

func (s *Service) listPeople(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	p := func() dbx.Params { return dbx.Params{"ws": ws, "min": MinSuggested} }
	named, err := s.people(e, "workspace = {:ws} AND hidden = 0 AND nameKey != '' AND faceCount > 0", p(), 1000)
	if err != nil {
		return err
	}
	suggested, err := s.people(e, "workspace = {:ws} AND hidden = 0 AND nameKey = '' AND faceCount >= {:min}", p(), 200)
	if err != nil {
		return err
	}
	var hiddenCount, reviewCount int
	_ = e.App.DB().NewQuery(`SELECT COUNT(*) FROM people WHERE workspace = {:ws} AND hidden = 1 AND faceCount > 0`).Bind(p()).Row(&hiddenCount)
	_ = e.App.DB().NewQuery(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws} AND suggested != '' AND person = ''`).Bind(p()).Row(&reviewCount)
	body := map[string]any{"people": named, "suggested": suggested, "hiddenCount": hiddenCount, "reviewCount": reviewCount, "progress": progress(e.App, ws)}
	if e.Request.URL.Query().Get("hidden") == "1" {
		hidden, err := s.people(e, "workspace = {:ws} AND hidden = 1 AND faceCount > 0", p(), 1000)
		if err != nil {
			return err
		}
		body["hidden"] = hidden
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, body)
}

func (s *Service) loadPerson(e *core.RequestEvent, ws string) (personRow, error) {
	var p personRow
	err := e.App.DB().NewQuery(personSelect + " WHERE id = {:id} AND workspace = {:ws}").Bind(dbx.Params{"id": e.Request.PathValue("id"), "ws": ws}).One(&p)
	if err != nil {
		return p, router.NewNotFoundError("Person not found", nil)
	}
	return p, nil
}

func (s *Service) getPerson(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	p, err := s.loadPerson(e, ws)
	if err != nil {
		return err
	}
	// People who share photos with this one: faces on the same items, grouped by person.
	var often []struct {
		ID    string `db:"id"`
		Count int    `db:"n"`
	}
	if err := e.App.DB().NewQuery(`SELECT o.person AS id, COUNT(DISTINCT o.item) AS n FROM faces me
		JOIN faces o ON o.item = me.item AND o.person != me.person AND o.person != ''
		JOIN people op ON op.id = o.person AND op.nameKey != '' AND op.hidden = 0
		JOIN items oi ON oi.id = o.item AND oi.deleted = '' AND ` + photoscope.Condition("oi") + `
		WHERE me.workspace = {:ws} AND me.person = {:id}
		GROUP BY o.person ORDER BY n DESC, o.person LIMIT 8`).Bind(dbx.Params{"ws": ws, "id": p.ID}).All(&often); err != nil {
		return err
	}
	type withJSON struct {
		PersonJSON
		Count int `json:"count"`
	}
	out := []withJSON{}
	for _, o := range often {
		op, err := s.people(e, "id = {:id} AND workspace = {:ws}", dbx.Params{"id": o.ID, "ws": ws}, 1)
		if err == nil && len(op) == 1 {
			out = append(out, withJSON{op[0], o.Count})
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"person": s.personJSON(e, p), "oftenWith": out})
}

func cleanName(name string) (string, error) {
	name = strings.Join(strings.Fields(name), " ")
	if name == "" || utf8.RuneCountInString(name) > 80 {
		return "", router.NewBadRequestError("A name has 1 to 80 characters", nil)
	}
	return name, nil
}

func (s *Service) patchPerson(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	p, err := s.loadPerson(e, ws)
	if err != nil {
		return err
	}
	var in struct {
		Name      *string `json:"name"`
		Hidden    *bool   `json:"hidden"`
		CoverFace *string `json:"coverFace"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	set := dbx.Params{"id": p.ID, "now": stamp(s.Now())}
	q := []string{"updated = {:now}"}
	if in.Name != nil {
		name, err := cleanName(*in.Name)
		if err != nil {
			return err
		}
		if other, err := personByName(e.App, ws, name); err == nil && other.ID != p.ID {
			// Written by hand: PocketBase's error type reduces data values to validation codes, and the client needs the id.
			return e.JSON(http.StatusConflict, map[string]any{"status": http.StatusConflict, "message": "Someone already has this name.", "data": map[string]any{"conflict": other.ID}})
		}
		q = append(q, "name = {:name}", "nameKey = {:key}")
		set["name"], set["key"] = name, nameKey(name)
	}
	if in.Hidden != nil {
		q = append(q, "hidden = {:hidden}")
		set["hidden"] = *in.Hidden
	}
	if in.CoverFace != nil {
		if f, err := getFace(e.App, ws, *in.CoverFace); err != nil || f.Person != p.ID {
			return router.NewBadRequestError("The cover must be one of the person's faces", nil)
		}
		q = append(q, "coverFace = {:cover}")
		set["cover"] = *in.CoverFace
	}
	if _, err := e.App.DB().NewQuery("UPDATE people SET " + strings.Join(q, ", ") + " WHERE id = {:id}").Bind(set).Execute(); err != nil {
		return err
	}
	s.changed(ws)
	if in.Name != nil {
		s.learnSoon(ws) // a newly named group has a centre to look for in the unassigned faces
	}
	p, err = s.loadPerson(e, ws)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, s.personJSON(e, p))
}

func (s *Service) merge(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	var in struct {
		Into string   `json:"into"`
		From []string `json:"from"`
	}
	if err := e.BindBody(&in); err != nil || in.Into == "" || len(in.From) == 0 || len(in.From) > 100 {
		return router.NewBadRequestError("Send into and 1 to 100 people in from", err)
	}
	into, err := getPerson(e.App, ws, in.Into)
	if err != nil {
		return router.NewNotFoundError("Person not found", nil)
	}
	err = e.App.RunInTransaction(func(tx core.App) error {
		name := into.Name
		for _, id := range in.From {
			if id == into.ID {
				continue
			}
			from, err := getPerson(tx, ws, id)
			if errors.Is(err, errNotFound) {
				continue
			}
			if err != nil {
				return err
			}
			if name == "" && from.Name != "" {
				name = from.Name
			}
			var faces []faceRow
			if err := tx.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE workspace = {:ws} AND person = {:p}").Bind(dbx.Params{"ws": ws, "p": from.ID}).All(&faces); err != nil {
				return err
			}
			for _, f := range faces {
				if err := assign(tx, f, into.ID, ByUser); err != nil {
					return err
				}
			}
			// Suggestions for the merged person now point at the person it became.
			if _, err := tx.DB().NewQuery(`UPDATE faces SET suggested = {:into} WHERE workspace = {:ws} AND suggested = {:from}`).
				Bind(dbx.Params{"into": into.ID, "ws": ws, "from": from.ID}).Execute(); err != nil {
				return err
			}
			if _, err := tx.DB().NewQuery(`DELETE FROM people WHERE id = {:id}`).Bind(dbx.Params{"id": from.ID}).Execute(); err != nil {
				return err
			}
		}
		// The merged group is the user's: its faces are confirmed and a later grouping keeps them together.
		if _, err := tx.DB().NewQuery(`UPDATE faces SET assignedBy = 'user' WHERE workspace = {:ws} AND person = {:p} AND assignedBy = 'cluster'`).
			Bind(dbx.Params{"ws": ws, "p": into.ID}).Execute(); err != nil {
			return err
		}
		_, err := tx.DB().NewQuery(`UPDATE people SET name = {:name}, nameKey = {:key}, hidden = 0, updated = {:now} WHERE id = {:id}`).
			Bind(dbx.Params{"name": name, "key": nameKey(name), "now": stamp(s.Now()), "id": into.ID}).Execute()
		return err
	})
	if err != nil {
		return err
	}
	s.changed(ws)
	s.learnSoon(ws)
	p, err := s.loadPersonByID(e, ws, into.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, s.personJSON(e, p))
}

func (s *Service) loadPersonByID(e *core.RequestEvent, ws, id string) (personRow, error) {
	var p personRow
	err := e.App.DB().NewQuery(personSelect + " WHERE id = {:id} AND workspace = {:ws}").Bind(dbx.Params{"id": id, "ws": ws}).One(&p)
	return p, err
}

func (s *Service) hideMany(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	var in struct {
		IDs    []string `json:"ids"`
		Hidden *bool    `json:"hidden"`
	}
	if err := e.BindBody(&in); err != nil || len(in.IDs) == 0 || len(in.IDs) > 500 {
		return router.NewBadRequestError("Send 1 to 500 ids", err)
	}
	hidden := in.Hidden == nil || *in.Hidden
	for _, id := range in.IDs {
		if _, err := e.App.DB().NewQuery(`UPDATE people SET hidden = {:h}, updated = {:now} WHERE id = {:id} AND workspace = {:ws}`).
			Bind(dbx.Params{"h": hidden, "now": stamp(s.Now()), "id": id, "ws": ws}).Execute(); err != nil {
			return err
		}
	}
	s.changed(ws)
	return e.NoContent(http.StatusNoContent)
}

func (s *Service) deletePerson(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	p, err := s.loadPerson(e, ws)
	if err != nil {
		return err
	}
	err = e.App.RunInTransaction(func(tx core.App) error {
		var faces []faceRow
		if err := tx.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE workspace = {:ws} AND person = {:p}").Bind(dbx.Params{"ws": ws, "p": p.ID}).All(&faces); err != nil {
			return err
		}
		for _, f := range faces {
			if err := reject(tx, f, p.ID); err != nil {
				return err
			}
		}
		if _, err := tx.DB().NewQuery(`UPDATE faces SET suggested = '', suggestScore = 0 WHERE workspace = {:ws} AND suggested = {:p}`).
			Bind(dbx.Params{"ws": ws, "p": p.ID}).Execute(); err != nil {
			return err
		}
		_, err := tx.DB().NewQuery(`DELETE FROM people WHERE id = {:id}`).Bind(dbx.Params{"id": p.ID}).Execute()
		return err
	})
	if err != nil {
		return err
	}
	s.changed(ws)
	if err := s.enqueue(JobCluster, ws, s.Now().Add(LearnSettle), ""); err != nil { // their faces may be other people
		log.Printf("[faces] queue grouping of %s: %v", ws, err)
	}
	return e.NoContent(http.StatusNoContent)
}

// reviewItem is one question of the review queue.
type reviewItem struct {
	Face   FaceJSON        `json:"face"`
	Item   json.RawMessage `json:"item"`
	Person PersonJSON      `json:"person"`
	Refs   []string        `json:"refs"`
}

func (s *Service) review(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	limit, _ := strconv.Atoi(e.Request.URL.Query().Get("limit"))
	if limit < 1 || limit > 100 {
		limit = 20
	}
	const cond = `workspace = {:ws} AND suggested != '' AND person = ''`
	var total int
	if err := e.App.DB().NewQuery("SELECT COUNT(*) FROM faces WHERE " + cond).Bind(dbx.Params{"ws": ws}).Row(&total); err != nil {
		return err
	}
	var rows []faceRow
	if err := e.App.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE " + cond + " ORDER BY skipped, suggestScore DESC, id LIMIT {:limit}").
		Bind(dbx.Params{"ws": ws, "limit": limit}).All(&rows); err != nil {
		return err
	}
	names := map[string]string{}
	items := []reviewItem{}
	for _, f := range rows {
		p, err := s.loadPersonByID(e, ws, f.Suggested)
		if err != nil || p.Hidden {
			continue
		}
		var item struct {
			JSON string `db:"j"`
		}
		if err := e.App.DB().NewQuery(`SELECT json_object('id', id, 'name', name, 'takenLocal', takenLocal, 'thumbHash', COALESCE(thumbHash, ''),
			'thumbs', json(CASE WHEN json_valid(thumbs) THEN thumbs ELSE '{}' END),
			'meta', json_object('width', COALESCE(json_extract(meta, '$.width'), 0), 'height', COALESCE(json_extract(meta, '$.height'), 0))) AS j
			FROM items WHERE id = {:id} AND deleted = ''`).Bind(dbx.Params{"id": f.Item}).One(&item); err != nil {
			continue // trashed: its face waits until the photo is back
		}
		var refIDs []string
		_ = e.App.DB().NewQuery(`SELECT id FROM faces WHERE workspace = {:ws} AND person = {:p} ORDER BY assignedBy = 'user' DESC, quality DESC LIMIT 5`).
			Bind(dbx.Params{"ws": ws, "p": p.ID}).Column(&refIDs)
		refs := make([]string, 0, len(refIDs))
		for _, id := range refIDs {
			refs = append(refs, s.thumbURL(e, ws, id))
		}
		items = append(items, reviewItem{Face: s.faceJSON(e, f, names), Item: json.RawMessage(item.JSON), Person: s.personJSON(e, p), Refs: refs})
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{"total": total, "items": items})
}
