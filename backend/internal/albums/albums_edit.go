// @file albums_edit.go
// @description Membership edits of a manual album: bulk add, remove and move-before reorder in one transaction, with the gap-based `order` and its renumbering when neighbours get too close.
// Used by: albums.go (RegisterRoutes), items (AddPhotos for the import and share flows).
package albums

import (
	"database/sql"
	"drift/internal/albumdoc"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// --- edits ---------------------------------------------------------------------------------------------------------------

type editBody struct {
	Add        []string `json:"add"`
	Remove     []string `json:"remove"`
	MoveBefore *struct {
		ID     string `json:"id"`
		Before string `json:"before"`
	} `json:"moveBefore"`
}

func editItems(e *core.RequestEvent) error {
	a, err := load(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if a.Doc.Kind != albumdoc.KindManual {
		return e.BadRequestError("A smart album fills itself from its rules; change the rules instead", nil)
	}
	var body editBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", nil)
	}
	if len(body.Add) > MaxIDsPerRequest || len(body.Remove) > MaxIDsPerRequest {
		return e.BadRequestError(fmt.Sprintf("At most %d ids per request", MaxIDsPerRequest), nil)
	}
	var added, removed int
	err = e.App.RunInTransaction(func(tx core.App) error {
		var err error
		if removed, err = removeItems(tx, a, body.Remove); err != nil {
			return err
		}
		if added, err = addItems(tx, a, e.Auth.Id, body.Add); err != nil {
			return err
		}
		if body.MoveBefore != nil {
			return moveBefore(tx, a, body.MoveBefore.ID, body.MoveBefore.Before)
		}
		return nil
	})
	if err != nil {
		var api *router.ApiError
		if errors.As(err, &api) {
			return err
		}
		return fmt.Errorf("edit album %s: %w", a.ID, err)
	}
	count, _, err := manualCount(e.App, a.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]int{"added": added, "removed": removed, "count": count})
}

func uniqueIDs(ids []string) []string {
	seen := make(map[string]bool, len(ids))
	out := ids[:0:0]
	for _, id := range ids {
		if id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

func inClause(prefix string, ids []string) (string, dbx.Params) {
	params := dbx.Params{}
	marks := make([]string, len(ids))
	for i, id := range ids {
		k := fmt.Sprintf("%s%d", prefix, i)
		marks[i] = "{:" + k + "}"
		params[k] = id
	}
	return "(" + strings.Join(marks, ",") + ")", params
}

// AddPhotos appends photos to a manual album in a transaction; the memories "snapshot" album uses it. Photos of other
// workspaces, in the trash or that are not media are skipped. It returns how many were added.
func AddPhotos(tx core.App, workspace, albumID, user string, ids []string) (int, error) {
	total := 0
	for start := 0; start < len(ids); start += MaxIDsPerRequest {
		n, err := addItems(tx, album{ID: albumID, Workspace: workspace}, user, ids[start:min(start+MaxIDsPerRequest, len(ids))])
		if err != nil {
			return total, err
		}
		total += n
	}
	return total, nil
}

// removeItems drops members; ids that are not members are ignored.
func removeItems(tx core.App, a album, ids []string) (int, error) {
	ids = uniqueIDs(ids)
	total := 0
	for start := 0; start < len(ids); start += 400 {
		in, params := inClause("r", ids[start:min(start+400, len(ids))])
		params["album"] = a.ID
		res, err := tx.DB().NewQuery("DELETE FROM album_items WHERE album = {:album} AND item IN " + in).Bind(params).Execute()
		if err != nil {
			return 0, err
		}
		n, _ := res.RowsAffected()
		total += int(n)
	}
	return total, nil
}

// addItems appends photos of the workspace that are not members yet, in the order given, with gaps in `order`.
// Adding twice does nothing; ids of other workspaces, of trashed items and of non-media are skipped.
func addItems(tx core.App, a album, user string, ids []string) (int, error) {
	ids = uniqueIDs(ids)
	if len(ids) == 0 {
		return 0, nil
	}
	var top sql.NullFloat64
	if err := tx.DB().NewQuery("SELECT MAX(`order`) FROM album_items WHERE album = {:album}").Bind(dbx.Params{"album": a.ID}).Row(&top); err != nil {
		return 0, err
	}
	next := top.Float64
	valid := make(map[string]bool, len(ids))
	for start := 0; start < len(ids); start += 400 {
		in, params := inClause("a", ids[start:min(start+400, len(ids))])
		params["ws"] = a.Workspace
		var ok []string
		if err := tx.DB().NewQuery("SELECT id FROM items WHERE " + mediaCondition + " AND id IN " + in).Bind(params).Column(&ok); err != nil {
			return 0, err
		}
		for _, id := range ok {
			valid[id] = true
		}
	}
	stamp := time.Now().UTC().Format("2006-01-02 15:04:05.000Z")
	added := 0
	for _, id := range ids {
		if !valid[id] {
			continue
		}
		res, err := tx.DB().NewQuery("INSERT INTO album_items (id, created, workspace, album, item, `order`, addedBy) VALUES ({:id}, {:created}, {:ws}, {:album}, {:item}, {:order}, {:user}) ON CONFLICT (album, item) DO NOTHING").
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "created": stamp, "ws": a.Workspace, "album": a.ID, "item": id, "order": next + gap, "user": user}).Execute()
		if err != nil {
			return 0, err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			next += gap
			added++
		}
	}
	return added, nil
}

// moveBefore puts one member in front of another (an empty `before` moves it to the end). The new key is the middle of
// its new neighbours, so nothing is renumbered; two neighbours squeezed together renumber the album once.
func moveBefore(tx core.App, a album, id, before string) error {
	order := func(item string) (float64, error) {
		var o float64
		err := tx.DB().NewQuery("SELECT `order` FROM album_items WHERE album = {:album} AND item = {:item}").Bind(dbx.Params{"album": a.ID, "item": item}).Row(&o)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, router.NewBadRequestError("Both photos must be in the album", nil)
		}
		return o, err
	}
	if _, err := order(id); err != nil {
		return err
	}
	for attempt := 0; attempt < 2; attempt++ {
		var target float64
		if before == "" {
			var top sql.NullFloat64
			if err := tx.DB().NewQuery("SELECT MAX(`order`) FROM album_items WHERE album = {:album}").Bind(dbx.Params{"album": a.ID}).Row(&top); err != nil {
				return err
			}
			target = top.Float64 + gap
		} else {
			b, err := order(before)
			if err != nil {
				return err
			}
			var prev sql.NullFloat64
			if err := tx.DB().NewQuery("SELECT MAX(`order`) FROM album_items WHERE album = {:album} AND `order` < {:b} AND item != {:id}").
				Bind(dbx.Params{"album": a.ID, "b": b, "id": id}).Row(&prev); err != nil {
				return err
			}
			if !prev.Valid {
				target = b - gap
			} else if b-prev.Float64 < minGap*2 {
				if err := renumber(tx, a.ID); err != nil {
					return err
				}
				continue
			} else {
				target = (b + prev.Float64) / 2
			}
		}
		_, err := tx.DB().NewQuery("UPDATE album_items SET `order` = {:o} WHERE album = {:album} AND item = {:id}").Bind(dbx.Params{"o": target, "album": a.ID, "id": id}).Execute()
		return err
	}
	return nil
}

// renumber spaces every member of an album `gap` apart again, keeping their order.
func renumber(tx core.App, albumID string) error {
	_, err := tx.DB().NewQuery("UPDATE album_items SET `order` = (SELECT n.rn * {:gap} FROM (SELECT item, row_number() OVER (ORDER BY `order`, item) AS rn FROM album_items WHERE album = {:album}) n WHERE n.item = album_items.item) WHERE album = {:album}").
		Bind(dbx.Params{"gap": gap, "album": albumID}).Execute()
	return err
}
