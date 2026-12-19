// @file settings.go
// @description People settings per workspace (table `face_settings`): on or off, Pause, Only at night, a purge in progress, and the count of new faces since the last grouping. Also the night window (01:00–06:00 server time) and the one-time member notice (`face_notices`).
// Used by: scan.go (the gate), routes_settings.go, cluster.go, purge.go.
package faces

import (
	"database/sql"
	"errors"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Settings are one workspace's People settings.
type Settings struct {
	Enabled   bool `db:"enabled" json:"enabled"`
	NightOnly bool `db:"nightOnly" json:"nightOnly"`
	Paused    bool `db:"paused" json:"paused"`
	Purging   bool `db:"purging" json:"purging"`
	NewFaces  int  `db:"newFaces" json:"-"`
}

// The night window, in server time: analysis with "Only at night" runs from NightStart to NightEnd.
const (
	NightStart = 1
	NightEnd   = 6
)

// LoadSettings reads a workspace's settings; a workspace that never turned People on has the defaults (off; "Only at night" is off too, so the first analysis starts at once).
func LoadSettings(app core.App, workspace string) (Settings, error) {
	s := Settings{}
	err := app.DB().NewQuery(`SELECT enabled, nightOnly, paused, purging, newFaces FROM face_settings WHERE workspace = {:ws}`).
		Bind(dbx.Params{"ws": workspace}).One(&s)
	if errors.Is(err, sql.ErrNoRows) {
		return Settings{}, nil
	}
	return s, err
}

func saveSettings(app core.App, workspace string, s Settings, now time.Time) error {
	_, err := app.DB().NewQuery(`INSERT INTO face_settings (workspace, enabled, nightOnly, paused, purging, enabledAt, updated)
		VALUES ({:ws}, {:on}, {:night}, {:paused}, {:purging}, CASE WHEN {:on} THEN {:now} ELSE '' END, {:now})
		ON CONFLICT(workspace) DO UPDATE SET enabled = excluded.enabled, nightOnly = excluded.nightOnly, paused = excluded.paused,
			purging = excluded.purging, updated = excluded.updated,
			enabledAt = CASE WHEN excluded.enabled AND NOT face_settings.enabled THEN excluded.enabledAt ELSE face_settings.enabledAt END`).
		Bind(dbx.Params{"ws": workspace, "on": s.Enabled, "night": s.NightOnly, "paused": s.Paused, "purging": s.Purging, "now": stamp(now)}).Execute()
	return err
}

// enabledWorkspaces lists the workspaces with People on (and not being purged).
func enabledWorkspaces(app core.App) ([]string, error) {
	var out []string
	err := app.DB().NewQuery(`SELECT workspace FROM face_settings WHERE enabled = 1 AND purging = 0`).Column(&out)
	return out, err
}

// inNight reports whether t lies in the night window.
func inNight(t time.Time) bool {
	h := t.Hour()
	return h >= NightStart && h < NightEnd
}

// nextNight is the start of the next night window after t (today's if it has not begun).
func nextNight(t time.Time) time.Time {
	start := time.Date(t.Year(), t.Month(), t.Day(), NightStart, 0, 0, 0, t.Location())
	if !t.Before(start) {
		start = start.AddDate(0, 0, 1)
	}
	return start
}

// Gate says whether analysis may run now and, when it may not but will later on its own, from when.
type Gate struct {
	Open bool
	// Next is when the gate opens by itself (the next night); zero when only a person can open it (off, paused).
	Next time.Time
}

// gate applies the settings to a moment.
func (s Settings) gate(now time.Time) Gate {
	switch {
	case !s.Enabled || s.Purging || s.Paused:
		return Gate{}
	case s.NightOnly && !inNight(now):
		return Gate{Next: nextNight(now)}
	}
	return Gate{Open: true}
}

// noticeDue reports whether a member has yet to read the notice that People is on.
func noticeDue(app core.App, workspace, user string) bool {
	var seen string
	err := app.DB().NewQuery(`SELECT seen FROM face_notices WHERE workspace = {:ws} AND user = {:u}`).
		Bind(dbx.Params{"ws": workspace, "u": user}).Row(&seen)
	return errors.Is(err, sql.ErrNoRows)
}

func markNotice(app core.App, workspace, user string, now time.Time) error {
	_, err := app.DB().NewQuery(`INSERT INTO face_notices (workspace, user, seen) VALUES ({:ws}, {:u}, {:now}) ON CONFLICT DO NOTHING`).
		Bind(dbx.Params{"ws": workspace, "u": user, "now": stamp(now)}).Execute()
	return err
}

// stamp formats like PocketBase's date fields.
func stamp(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000Z") }
