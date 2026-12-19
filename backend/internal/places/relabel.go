// @file relabel.go
// @description The `geo-relabel` job: walks the photos that have a position (through idx_items_gps, never opening a file) and rewrites meta.place when the geocoder version changed (new rules, a pack installed or removed). Also the one-time enqueue at start-up and after a pack change.
// Used by: internal/server (wiring, packs Changed callback).
//
// One run handles RelabelBatch photos per workspace and queues the next from a (lat, lon, rowid) cursor, which is the
// index order, so every run is a short index range scan. A photo whose ref already carries the current version is skipped,
// which makes the whole walk idempotent; an old "City, Country" string is always rewritten into ids.
package places

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

const (
	// RelabelJob is the job type; its target is "<workspace>:<lat>|<lon>|<rowid>" (the cursor), its workspace the workspace.
	RelabelJob = "geo-relabel"
	// RelabelBatch is how many photos one run visits.
	RelabelBatch = 1000

	versionParam = "drift_geo_version"
)

// RelabelQuery is the walk: the rows of idx_items_gps after the cursor, in index order. Exposed so the query-plan test runs the real SQL.
const RelabelQuery = `SELECT rowid AS rid, id, lat, lon, COALESCE(json_extract(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.place'), '') AS place
	FROM items WHERE workspace = {:ws} AND (lat != 0 OR lon != 0) AND deleted = ''
		AND (lat > {:lat} OR (lat = {:lat} AND (lon > {:lon} OR (lon = {:lon} AND rowid > {:rid}))))
	ORDER BY lat, lon, rowid LIMIT {:n}`

type relabelRow struct {
	RID   int64   `db:"rid"`
	ID    string  `db:"id"`
	Lat   float64 `db:"lat"`
	Lon   float64 `db:"lon"`
	Place string  `db:"place"`
}

func cursorTarget(ws string, lat, lon float64, rid int64) string {
	return ws + ":" + strconv.FormatFloat(lat, 'g', -1, 64) + "|" + strconv.FormatFloat(lon, 'g', -1, 64) + "|" + strconv.FormatInt(rid, 10)
}

func parseCursor(target string) (lat, lon float64, rid int64) {
	lat, lon = -1000, -1000
	_, rest, _ := strings.Cut(target, ":")
	parts := strings.Split(rest, "|")
	if len(parts) != 3 {
		return
	}
	la, e1 := strconv.ParseFloat(parts[0], 64)
	lo, e2 := strconv.ParseFloat(parts[1], 64)
	r, e3 := strconv.ParseInt(parts[2], 10, 64)
	if e1 != nil || e2 != nil || e3 != nil {
		return
	}
	return la, lo, r
}

func (g *Geocoder) runRelabel(ctx context.Context, job jobs.Job) error {
	lat, lon, rid := parseCursor(job.Target)
	var rows []relabelRow
	err := g.App.DB().NewQuery(RelabelQuery).
		Bind(dbx.Params{"ws": job.Workspace, "lat": lat, "lon": lon, "rid": rid, "n": RelabelBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("walk positions for the relabel: %w", err)
	}
	version := Version()
	changed := false
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		if old, ok := ParseRef(r.Place); ok && old.V == version {
			continue
		}
		ref, ok := Locate(r.Lat, r.Lon)
		var q string
		if ok {
			q = `UPDATE items SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.place', json({:place})) WHERE id = {:id}`
		} else if r.Place != "" {
			q = `UPDATE items SET meta = json_remove(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.place') WHERE id = {:id}`
		} else {
			continue
		}
		// `updated` stays: naming a place is not an edit.
		if _, err := g.App.DB().NewQuery(q).Bind(dbx.Params{"place": ref.JSON(), "id": r.ID}).Execute(); err != nil {
			return fmt.Errorf("relabel %s: %w", r.ID, err)
		}
		changed = true
	}
	if len(rows) == RelabelBatch {
		last := rows[len(rows)-1]
		_, err := jobs.Get(g.App).EnqueueSpec(ctx, jobs.Spec{Type: RelabelJob, Workspace: job.Workspace, Target: cursorTarget(job.Workspace, last.Lat, last.Lon, last.RID)})
		if err != nil {
			return err
		}
	}
	if changed && g.Changed != nil {
		g.Changed(job.Workspace)
	}
	return nil
}

// EnqueueRelabel queues the walk for every workspace and remembers the version it was queued for.
func EnqueueRelabel(ctx context.Context, app core.App, m *jobs.Manager) error {
	var ids []string
	if err := app.DB().NewQuery("SELECT id FROM workspaces").Column(&ids); err != nil {
		return fmt.Errorf("list workspaces for the relabel: %w", err)
	}
	for _, id := range ids {
		if _, err := m.EnqueueSpec(ctx, jobs.Spec{Type: RelabelJob, Workspace: id, Target: id + ":"}); err != nil {
			return err
		}
	}
	b, _ := json.Marshal(Version())
	return SetParam(app, versionParam, string(b))
}

// RelabelIfStale queues the walk when the geocoder version differs from the one the last walk was queued for (first start
// after an upgrade, or after the pack changed while the server was down).
func RelabelIfStale(ctx context.Context, app core.App, m *jobs.Manager) error {
	var seen string
	_ = json.Unmarshal([]byte(Param(app, versionParam)), &seen)
	if seen == Version() {
		return nil
	}
	return EnqueueRelabel(ctx, app, m)
}
