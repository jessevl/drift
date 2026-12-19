// @file context.go
// @description What a smart-folder query is evaluated for: the workspace, the requesting user, their time zone and week start, and "now". Also the access seam.
// Used by: compile.go, fields.go, evaluate.go and the endpoints.
//
// Results are always computed for the requester: `me`, starred and opened resolve per user, and relative dates resolve
// in the user's time zone. Nothing about a result is stored.
package engine

import (
	"encoding/json"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Context is the viewer a query runs for.
type Context struct {
	App       core.App
	Workspace string
	UserID    string
	Now       time.Time
	Loc       *time.Location
	// WeekStartsSunday is the user's preference; the week starts on Monday otherwise.
	WeekStartsSunday bool
	// WithSizes makes Evaluate (with a total) also sum the bytes and count the videos of the capped match set.
	WithSizes bool
}

// NewContext reads the user's time zone and week-start preference. An unknown time zone falls back to UTC.
func NewContext(app core.App, workspace, userID string, now time.Time) Context {
	c := Context{App: app, Workspace: workspace, UserID: userID, Now: now, Loc: time.UTC}
	var row struct {
		Timezone    string `db:"timezone"`
		Preferences string `db:"prefs"`
	}
	err := app.DB().NewQuery(`SELECT COALESCE(timezone, '') AS timezone, COALESCE(preferences, '') AS prefs FROM users WHERE id = {:id}`).
		Bind(dbx.Params{"id": userID}).One(&row)
	if err != nil {
		return c
	}
	if row.Timezone != "" {
		if loc, err := time.LoadLocation(row.Timezone); err == nil {
			c.Loc = loc
		}
	}
	if row.Preferences != "" {
		var prefs struct {
			WeekStart string `json:"weekStart"`
		}
		if json.Unmarshal([]byte(row.Preferences), &prefs) == nil {
			c.WeekStartsSunday = prefs.WeekStart == "sunday"
		}
	}
	return c
}

// accessPredicate is the one place per-item access would be applied. Every workspace member can open every item
// today, so it matches everything; if per-item access ever lands, this is the only function that changes, and results
// stay "computed for the requesting user".
func accessPredicate(_ Context, _ string) string { return "1 = 1" }
