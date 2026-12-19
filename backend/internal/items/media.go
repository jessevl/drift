// @file media.go
// @description The media timeline: photos and videos of a workspace, newest capture first, one keyset page at a time, in either direction, from a jump point, or only a user's favourites or screenshots.
// Used by: GET /api/media (browse_routes.go), the Photos view and a person's page (`person`).
//
// The queries repeat an index's condition verbatim (`type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%')
// AND deleted = ”` for idx_items_media_local; the screenshot condition for idx_items_screens_local), which is what lets SQLite use
// the partial index (asserted in migrations/plans_test.go). The order and the cursor are the local capture time
// (`takenLocal`, migration 040a: EXIF or container metadata plus the offset where the photo was taken; the upload time
// until the extraction job has read the file), so day and month boundaries are the photographer's, not UTC.
package items

import (
	"database/sql"
	"drift/internal/photoscope"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MediaPage is one page of the timeline.
type MediaPage struct {
	Items []ListItem `json:"items"`
	// NextCursor continues toward older photos; PrevCursor toward newer ones (only set when there are newer photos).
	NextCursor *string `json:"nextCursor"`
	PrevCursor *string `json:"prevCursor"`
}

// MediaQuery selects a page of the timeline.
type MediaQuery struct {
	Workspace string
	// Kind is "photo", "video" or "" for both.
	Kind string
	// User is whose favourites Starred means.
	User string
	// Starred keeps the user's favourites; Screenshot keeps images marked `meta.screenshot`.
	Starred, Screenshot bool
	// Places keeps photos and videos with a GPS position (the Places chip).
	Places bool
	// NoLocation keeps photos and videos without a GPS position (the "No location" filter, where Set location is offered).
	NoLocation bool
	// Person keeps the photos with a face of that person (People, migration 043a; idx_faces_person).
	Person string
	// Q keeps the photos and videos whose words match: name, place, camera and month (the words stored in docText), as typed in Photos' search. Every word is a prefix, all of them must match.
	Q string
	// Pictures adds the photos a recent picture search of Q found (search by picture, internal/compass) to the word matches.
	Pictures bool
	// PicturesOnly (`pic=only`) keeps only those picture matches, without the word matches: the palette's "By picture" group, which lists them apart from the photos found by their words.
	PicturesOnly bool
	Cursor       string
	// Dir is "older" (default) or "newer"; newer pages come back newest first as well.
	Dir string
	// At is `YYYY-MM` or `YYYY-MM-DD`: start at the first photo at or before the end of that month or day.
	At    string
	Limit string
}

// ListMedia returns photos (kind "photo"), videos ("video") or both ("") of a workspace.
func ListMedia(app core.App, workspace, kind, cursor, limit string) (*MediaPage, error) {
	return ListMediaQuery(app, MediaQuery{Workspace: workspace, Kind: kind, Cursor: cursor, Limit: limit})
}

// mediaCursor is the position after which a page continues.
type mediaCursor struct{ key, id string }

func (c mediaCursor) encode() string {
	raw, _ := json.Marshal(cursorData{Key: c.key, ID: c.id})
	return base64.RawURLEncoding.EncodeToString(raw)
}

func decodeMediaCursor(s string) (mediaCursor, error) {
	raw, err := base64.RawURLEncoding.DecodeString(s)
	var c cursorData
	if err != nil || json.Unmarshal(raw, &c) != nil || c.ID == "" {
		return mediaCursor{}, errInvalid("Invalid cursor")
	}
	return mediaCursor{c.Key, c.ID}, nil
}

const dbTimeLayout = "2006-01-02 15:04:05.000Z"

// atBoundary turns `at` into the cursor just after the end of the month or day: a page "older" than it starts with the
// newest photo at or before that end. The empty id sorts before every real id, so the comparison is on the time alone.
func atBoundary(at string) (mediaCursor, error) {
	var start time.Time
	var err error
	switch len(at) {
	case 7:
		start, err = time.Parse("2006-01", at)
		start = start.AddDate(0, 1, 0)
	case 10:
		start, err = time.Parse("2006-01-02", at)
		start = start.AddDate(0, 0, 1)
	default:
		err = errInvalid("at must be YYYY-MM or YYYY-MM-DD")
	}
	if err != nil {
		return mediaCursor{}, errInvalid("at must be YYYY-MM or YYYY-MM-DD")
	}
	return mediaCursor{key: start.UTC().Format(dbTimeLayout), id: ""}, nil
}

func parseMediaLimit(limit string) (int, error) {
	if limit == "" {
		return 120, nil
	}
	v, err := strconv.Atoi(limit)
	if err != nil || v < 1 {
		return 0, errInvalid("limit must be a positive number")
	}
	return min(v, MaxListLimit), nil
}

// mediaWhere is the condition shared by every media query, and its parameters.
func mediaWhere(q MediaQuery) (string, dbx.Params, error) {
	where := "workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0 AND timelineHidden = 0 AND " + photoscope.Condition("items")
	switch q.Kind {
	case "":
	case "photo":
		where += " AND mime LIKE 'image/%'"
	case "video":
		where += " AND mime LIKE 'video/%'"
	default:
		return "", nil, errInvalid("kind must be photo or video")
	}
	if q.Screenshot {
		if q.Kind == "video" {
			return "", nil, errInvalid("screenshots are photos")
		}
		where += " AND mime LIKE 'image/%' AND json_extract(meta, '$.screenshot') = 1"
	}
	if q.Places && q.NoLocation {
		return "", nil, errInvalid("places and nolocation cannot be combined")
	}
	if q.Places {
		where += " AND " + placesCondition
	}
	if q.NoLocation {
		where += " AND " + noLocationCondition
	}
	params := dbx.Params{"ws": q.Workspace}
	if q.Person != "" {
		where += " AND id IN (SELECT item FROM faces WHERE workspace = {:ws} AND person = {:person})"
		params["person"] = q.Person
	}
	if q.Q != "" {
		match := mediaMatch(q.Q)
		words := "rowid IN (SELECT rowid FROM items_fts WHERE items_fts MATCH {:match})"
		if match == "" {
			// Only punctuation was typed: no word matches it.
			words = "0"
		} else {
			params["match"] = match
		}
		if ids := pictureMatchesOf(q); len(ids) > 0 {
			marks := make([]string, len(ids))
			for i, id := range ids {
				key := fmt.Sprintf("pic%d", i)
				marks[i], params[key] = "{:"+key+"}", id
			}
			if q.PicturesOnly {
				where += " AND id IN (" + strings.Join(marks, ", ") + ")"
			} else {
				where += " AND (" + words + " OR id IN (" + strings.Join(marks, ", ") + "))"
			}
		} else if q.PicturesOnly {
			// No picture search of these words is remembered: nothing was found by picture.
			where += " AND 0"
		} else {
			where += " AND " + words
		}
	}
	return where, params, nil
}

// PictureMatches returns the photos a recent picture search of a query found (internal/compass sets it; it never asks
// Compass itself, so a listing never waits for AI). Nil without Compass.
var PictureMatches func(workspace, q string) []string

// pictureMatchesOf is the picture matches the query asks for, at most 200.
func pictureMatchesOf(q MediaQuery) []string {
	if !q.Pictures || PictureMatches == nil {
		return nil
	}
	ids := PictureMatches(q.Workspace, q.Q)
	return ids[:min(len(ids), 200)]
}

// mediaMatch turns what was typed into an FTS5 query: each word a quoted prefix ("port" finds "Portugal"), all of them required. The search package has the same rule for the palette; it cannot be imported here.
func mediaMatch(typed string) string {
	if len(typed) > 200 {
		typed = typed[:200]
	}
	strip := strings.NewReplacer(`"`, "", "{", "", "}", "", "(", "", ")", "", "^", "", ":", "", "*", "")
	var terms []string
	for _, word := range strings.Fields(typed) {
		if word = strip.Replace(word); word != "" {
			terms = append(terms, `"`+word+`"*`)
		}
	}
	return strings.Join(terms, " ")
}

// ListMediaQuery returns one page of the timeline.
func ListMediaQuery(app core.App, q MediaQuery) (*MediaPage, error) {
	n, err := parseMediaLimit(q.Limit)
	if err != nil {
		return nil, err
	}
	newer := false
	switch q.Dir {
	case "", "older":
	case "newer":
		newer = true
	default:
		return nil, errInvalid("dir must be older or newer")
	}
	var from *mediaCursor
	switch {
	case q.At != "" && q.Cursor != "":
		return nil, errInvalid("at and cursor cannot be combined")
	case q.At != "":
		if newer {
			return nil, errInvalid("at starts an older page")
		}
		b, err := atBoundary(q.At)
		if err != nil {
			return nil, err
		}
		from = &b
	case q.Cursor != "":
		c, err := decodeMediaCursor(q.Cursor)
		if err != nil {
			return nil, err
		}
		from = &c
	case newer:
		return nil, errInvalid("dir=newer needs a cursor")
	}
	where, params, err := mediaWhere(q)
	if err != nil {
		return nil, err
	}

	if q.Starred {
		// The favourites are the user's few starred rows (idx_uis_starred); the items are read by primary key and keyset
		// paged like the timeline, so there is no cap and no in-memory sort.
		where += " AND id IN (SELECT item FROM user_item_state WHERE user = {:suser} AND starred = 1)"
		params["suser"] = q.User
	}
	page, err := indexedPage(app, where, params, from, newer, n)
	if err != nil {
		return nil, err
	}
	if page.Items == nil {
		page.Items = []ListItem{}
	}
	// A jump has to know whether there is more above it, so the window can grow upward.
	if q.At != "" && from != nil {
		prev := *from
		if len(page.Items) > 0 {
			prev = mediaCursor{page.Items[0].TakenLocal, page.Items[0].ID}
		}
		more, err := anyNewer(app, where, params, prev)
		if err != nil {
			return nil, err
		}
		if more {
			s := prev.encode()
			page.PrevCursor = &s
		}
	}
	return page, nil
}

// indexedPage reads a page straight off the media (or screenshot) index in the direction asked.
func indexedPage(app core.App, where string, params dbx.Params, from *mediaCursor, newer bool, n int) (*MediaPage, error) {
	params["limit"] = n + 1
	order := "ORDER BY takenLocal DESC, id DESC"
	if from != nil {
		if newer {
			where += " AND (takenLocal, id) > ({:key}, {:after})"
			order = "ORDER BY takenLocal ASC, id ASC"
		} else {
			where += " AND (takenLocal, id) < ({:key}, {:after})"
		}
		params["key"], params["after"] = from.key, from.id
	}
	var rows []ListItem
	if err := app.DB().NewQuery("SELECT " + listColumnsFor(ShapeTiles) + " FROM items WHERE " + where + " " + order + " LIMIT {:limit}").Bind(params).All(&rows); err != nil {
		return nil, err
	}
	page := &MediaPage{Items: rows}
	more := len(rows) > n
	if more {
		page.Items = rows[:n]
	}
	if newer {
		// Same order as every other page: newest first, so the client prepends without reversing.
		for i, j := 0, len(page.Items)-1; i < j; i, j = i+1, j-1 {
			page.Items[i], page.Items[j] = page.Items[j], page.Items[i]
		}
		if more {
			first := page.Items[0]
			s := mediaCursor{first.TakenLocal, first.ID}.encode()
			page.PrevCursor = &s
		}
		return page, nil
	}
	if more {
		last := page.Items[n-1]
		s := mediaCursor{last.TakenLocal, last.ID}.encode()
		page.NextCursor = &s
	}
	return page, nil
}

// anyNewer reports whether a photo newer than the cursor exists (one index seek).
func anyNewer(app core.App, where string, params dbx.Params, c mediaCursor) (bool, error) {
	p := dbx.Params{"key": c.key, "after": c.id}
	for k, v := range params {
		p[k] = v
	}
	var row struct {
		ID string `db:"id"`
	}
	err := app.DB().NewQuery("SELECT id FROM items WHERE " + where + " AND (takenLocal, id) > ({:key}, {:after}) ORDER BY takenLocal ASC, id ASC LIMIT 1").Bind(p).One(&row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}
