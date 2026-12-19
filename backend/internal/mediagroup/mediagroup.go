// @file mediagroup.go
// @description Live-photo and burst grouping: sets `items.mediaGroup` from the key the extract job found (`meta.group`) and decides which members the timeline shows (`items.timelineHidden`), in one transaction, in whichever order the members arrive.
// Used by: internal/analyze (the `group` step), internal/items (Keep only this, Make cover).
//
// Which member is shown:
//   - live:<id>: the still. The video is hidden as soon as a still of the group exists; until then (the MOV arrived
//     first) it is an ordinary video. When the still arrives the video turns hidden and the month counters move by a
//     delta (the triggers of migration 041b see `timelineHidden` change), so the status line counts the pair once.
//   - burst:<id>: exactly one member, the cover. A camera-named cover wins, otherwise the first member that arrived
//     keeps its place. A member that joins later is hidden. "Make cover" changes the choice and it stays.
//
// No time heuristics are used: near-shots without a key are the business of the Similar view.
package mediagroup

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// member is one row of a group.
type member struct {
	ID     string `db:"id"`
	Mime   string `db:"mime"`
	Hidden int    `db:"timelineHidden"`
	Cover  int    `db:"cover"`
	Key    string `db:"takenLocal"`
}

// Sync makes the item's `mediaGroup` and the visibility of its group agree with its `meta.group`. It is idempotent and
// reports whether it changed anything the timeline shows.
func Sync(app core.App, id string) (changed bool, err error) {
	err = app.RunInTransaction(func(tx core.App) error {
		var row struct {
			Workspace string `db:"workspace"`
			Group     string `db:"mediaGroup"`
			Meta      string `db:"meta"`
			Deleted   string `db:"deleted"`
		}
		if err := tx.DB().NewQuery("SELECT workspace, mediaGroup, COALESCE(meta, '') AS meta, deleted FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&row); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			return err
		}
		var meta struct {
			Group *struct {
				Kind  string `json:"kind"`
				Key   string `json:"key"`
				Cover bool   `json:"cover"`
			} `json:"group"`
		}
		_ = json.Unmarshal([]byte(row.Meta), &meta)
		want, cover := "", 0
		if g := meta.Group; g != nil && (g.Kind == "live" || g.Kind == "burst") && g.Key != "" {
			want = g.Kind + ":" + g.Key
			if g.Cover {
				cover = 1
			}
		}
		if row.Group != "" && row.Group != want {
			if err := leave(tx, row.Workspace, id, row.Group); err != nil {
				return err
			}
			changed = true
		}
		if want == "" {
			return nil
		}
		if row.Group != want {
			if _, err := tx.DB().NewQuery("UPDATE items SET mediaGroup = {:g} WHERE id = {:id}").Bind(dbx.Params{"g": want, "id": id}).Execute(); err != nil {
				return fmt.Errorf("join group %s: %w", want, err)
			}
		}
		moved, err := arrange(tx, row.Workspace, want, id, cover == 1 && row.Group != want)
		changed = changed || moved || row.Group != want
		return err
	})
	return changed, err
}

// leave takes an item out of its group; when it was the one shown, another member takes its place.
func leave(tx core.App, workspace, id, group string) error {
	if _, err := tx.DB().NewQuery("UPDATE items SET mediaGroup = '', timelineHidden = 0 WHERE id = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
		return err
	}
	_, err := arrange(tx, workspace, group, "", false)
	return err
}

func members(tx core.App, workspace, group string) ([]member, error) {
	var out []member
	err := tx.DB().NewQuery(`SELECT id, mime, timelineHidden, CASE WHEN json_extract(meta, '$.group.cover') = 1 THEN 1 ELSE 0 END AS cover,
			COALESCE(takenLocal, '') AS takenLocal
		FROM items WHERE workspace = {:ws} AND mediaGroup = {:g} AND mediaGroup != '' AND type = 'file' AND deleted = '' ORDER BY id`).
		Bind(dbx.Params{"ws": workspace, "g": group}).All(&out)
	return out, err
}

// arrange applies the visibility rule of the group's kind. arrived is the member that just joined (may be empty).
func arrange(tx core.App, workspace, group, arrived string, arrivedCover bool) (bool, error) {
	ms, err := members(tx, workspace, group)
	if err != nil || len(ms) == 0 {
		return false, err
	}
	hide := map[string]bool{}
	if strings.HasPrefix(group, "live:") {
		var hasStill bool
		for _, m := range ms {
			if strings.HasPrefix(m.Mime, "image/") {
				hasStill = true
			}
		}
		for _, m := range ms {
			hide[m.ID] = hasStill && strings.HasPrefix(m.Mime, "video/")
		}
	} else {
		shown := ""
		var visible []member
		for _, m := range ms {
			if m.Hidden == 0 {
				visible = append(visible, m)
			}
		}
		switch {
		case len(visible) == 1 && !(arrivedCover && visible[0].ID != arrived && visible[0].Cover == 0 && arrived != ""):
			shown = visible[0].ID
		default:
			// Several or no visible members, or a camera-named cover arrived: the cover, else the first by capture time.
			best := ms[0]
			for _, m := range ms[1:] {
				if m.Cover > best.Cover || (m.Cover == best.Cover && m.Key < best.Key) {
					best = m
				}
			}
			shown = best.ID
		}
		for _, m := range ms {
			hide[m.ID] = m.ID != shown
		}
	}
	changed := false
	for _, m := range ms {
		want := 0
		if hide[m.ID] {
			want = 1
		}
		if want == m.Hidden {
			continue
		}
		if _, err := tx.DB().NewQuery("UPDATE items SET timelineHidden = {:h} WHERE id = {:id}").Bind(dbx.Params{"h": want, "id": m.ID}).Execute(); err != nil {
			return false, fmt.Errorf("set timelineHidden on %s: %w", m.ID, err)
		}
		changed = true
	}
	return changed, nil
}

// MakeCover shows the member and hides the rest of its burst. It is a no-op for live photos.
func MakeCover(app core.App, id string) error {
	return app.RunInTransaction(func(tx core.App) error {
		var row struct {
			Workspace string `db:"workspace"`
			Group     string `db:"mediaGroup"`
		}
		if err := tx.DB().NewQuery("SELECT workspace, mediaGroup FROM items WHERE id = {:id} AND deleted = ''").Bind(dbx.Params{"id": id}).One(&row); err != nil {
			return err
		}
		if !strings.HasPrefix(row.Group, "burst:") {
			return nil
		}
		ms, err := members(tx, row.Workspace, row.Group)
		if err != nil {
			return err
		}
		for _, m := range ms {
			want := 1
			if m.ID == id {
				want = 0
			}
			if want == m.Hidden {
				continue
			}
			if _, err := tx.DB().NewQuery("UPDATE items SET timelineHidden = {:h} WHERE id = {:id}").Bind(dbx.Params{"h": want, "id": m.ID}).Execute(); err != nil {
				return err
			}
		}
		return nil
	})
}
