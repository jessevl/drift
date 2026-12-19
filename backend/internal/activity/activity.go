// @file activity.go
// @description The activity log: records what people did to items, and combines bursts into one row with a count.
// Used by: internal/items (create and rename hooks, move, trash and restore endpoints), the activity endpoints, the prune job.
//
// A burst is the same actor doing the same action under the same parent within 60 seconds of the previous event: it
// updates one row ("added 12 photos") instead of adding twelve. The window slides, so a long upload stays one row. A
// combined row belongs to the parent folder (`item` is the parent's id), because the folder is what the burst touched;
// a single event belongs to its item. `data` holds {name, type, parent, count, names, last}. A restore of a page to an
// earlier version never joins a burst: restoring the same page again updates its own row (recordVersionRestore).
package activity

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Actions that Record accepts; they are the values of the collection's `action` select.
const (
	Created = "created"
	// Versioned is a new version of a file (an editor save, an upload over the same name).
	Versioned = "versioned"
	Renamed   = "renamed"
	Moved     = "moved"
	Deleted   = "deleted"
	Restored  = "restored"
	// Edited is one editing session of one person on one page, see edited.go.
	Edited = "edited"
	// Sharing.
	Shared              = "shared"
	LinkOpened          = "link_opened"
	DownloadedViaLink   = "downloaded_via_link"
	FileRequestReceived = "file_request_received"
)

// CombineWindow is how long after the last event of a burst the next one still joins it.
const CombineWindow = 60 * time.Second

// Retention is how long entries are kept.
const Retention = 180 * 24 * time.Hour

// CreateAbsorb is how long after a person created an item their own rename or first edits of it still belong to the "created" row: a new page is named and written in its first minutes, and that is one thing in the log, not three ("created Untitled", "renamed Untitled to X", "edited X").
const CreateAbsorb = 5 * time.Minute

// lookback bounds the rows a combine looks at: bursts older than this are never extended.
const lookback = 6 * time.Hour

// maxNames is how many item names a combined row keeps for display.
const maxNames = 3

// now is the clock; tests replace it.
var now = time.Now

// Event is one thing a person did.
type Event struct {
	Workspace string
	Item      string
	Actor     string
	Action    string
	Name      string
	Type      string
	// Parent is the folder the item lives in after the action; "" is the workspace root.
	Parent string
	// To is the destination folder's name for moves and restores, when known.
	To string
	// From is the previous name of a rename.
	From string
	// By is the name an anonymous sender gave (file requests).
	By string
	// Version describes the page version a restore went back to (its label or its time).
	Version string
	// Editor names the program that made a versioned save ("office" for the document editor); empty for uploads.
	Editor string
}

// Data is the JSON stored in `data`.
type Data struct {
	Name   string   `json:"name"`
	Type   string   `json:"type"`
	Parent string   `json:"parent"`
	Count  int      `json:"count"`
	Names  []string `json:"names"`
	To     string   `json:"to,omitempty"`
	From   string   `json:"from,omitempty"`
	By     string   `json:"by,omitempty"`
	Last   string   `json:"last"`
	// Edits counts the saves of an editing session (action "edited").
	Edits int `json:"edits,omitempty"`
	// Version is the label or time of the version a restore went back to.
	Version string `json:"version,omitempty"`
	// Editor is "office" for a save made in the document editor.
	Editor string `json:"editor,omitempty"`
}

func dbTime(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000Z") }

// Record adds the event to the log, or to the burst it continues. It uses db, so passing a transaction's builder keeps
// the entry in that transaction.
func Record(db dbx.Builder, ev Event) error {
	if ev.Workspace == "" || ev.Action == "" {
		return fmt.Errorf("record activity: workspace and action are required")
	}
	t := now()
	last := dbTime(t)

	// A rename right after the person's own create of the item only gives the create row its name.
	if ev.Action == Renamed {
		merged, err := renameCreated(db, ev, t)
		if err != nil || merged {
			return err
		}
	}

	// Going back to an earlier version of a page is one thing done to that page, however often it is tried: it never joins a burst.
	if ev.Action == Restored && ev.Version != "" {
		return recordVersionRestore(db, ev, t)
	}

	var rows []struct {
		ID   string `db:"id"`
		Data string `db:"data"`
	}
	err := db.NewQuery(`SELECT id, COALESCE(data, '') AS data FROM activity
		WHERE workspace = {:ws} AND actor = {:actor} AND action = {:action} AND created >= {:since}
		ORDER BY created DESC LIMIT 20`).
		Bind(dbx.Params{"ws": ev.Workspace, "actor": ev.Actor, "action": ev.Action, "since": dbTime(t.Add(-lookback))}).All(&rows)
	if err != nil {
		return fmt.Errorf("record activity: find burst: %w", err)
	}
	cutoff := dbTime(t.Add(-CombineWindow))
	for _, row := range rows {
		var d Data
		if json.Unmarshal([]byte(row.Data), &d) != nil || d.Count == 0 || d.Parent != ev.Parent || d.Last < cutoff || d.Version != "" {
			continue
		}
		d.Count++
		d.Last = last
		if d.Type != ev.Type {
			d.Type = ""
		}
		if len(d.Names) < maxNames {
			d.Names = append(d.Names, ev.Name)
		}
		encoded, err := json.Marshal(d)
		if err != nil {
			return err
		}
		// A burst belongs to the folder it touched.
		_, err = db.NewQuery(`UPDATE activity SET data = {:data}, item = {:item} WHERE id = {:id}`).
			Bind(dbx.Params{"data": string(encoded), "item": ev.Parent, "id": row.ID}).Execute()
		return err
	}

	encoded, err := json.Marshal(Data{Name: ev.Name, Type: ev.Type, Parent: ev.Parent, Count: 1, Names: []string{ev.Name}, To: ev.To, From: ev.From, By: ev.By, Version: ev.Version, Editor: ev.Editor, Last: last})
	if err != nil {
		return err
	}
	_, err = db.NewQuery(`INSERT INTO activity (id, created, workspace, item, actor, action, data)
		VALUES ({:id}, {:created}, {:ws}, {:item}, {:actor}, {:action}, {:data})`).
		Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "created": last, "ws": ev.Workspace, "item": ev.Item, "actor": ev.Actor, "action": ev.Action, "data": string(encoded)}).Execute()
	return err
}

// recordVersionRestore logs a restore of a page to an earlier version: a later restore of the same page by the same person within
// CombineWindow updates that row (the version it went back to, the time), so restoring three times in a row reads as one restore.
func recordVersionRestore(db dbx.Builder, ev Event, t time.Time) error {
	last := dbTime(t)
	var row struct {
		ID   string `db:"id"`
		Data string `db:"data"`
	}
	err := db.NewQuery(`SELECT id, COALESCE(data, '') AS data FROM activity
		WHERE workspace = {:ws} AND actor = {:actor} AND action = {:action} AND item = {:item} AND created >= {:since}
		ORDER BY created DESC, id DESC LIMIT 1`).
		Bind(dbx.Params{"ws": ev.Workspace, "actor": ev.Actor, "action": Restored, "item": ev.Item, "since": dbTime(t.Add(-lookback))}).One(&row)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("record activity: find restore of %s: %w", ev.Item, err)
	}
	var d Data
	if err == nil && json.Unmarshal([]byte(row.Data), &d) == nil && d.Count == 1 && d.Version != "" && d.Last >= dbTime(t.Add(-CombineWindow)) {
		d.Name, d.Version, d.Last = ev.Name, ev.Version, last
		d.Names = []string{ev.Name}
		encoded, err := json.Marshal(d)
		if err != nil {
			return err
		}
		_, err = db.NewQuery(`UPDATE activity SET data = {:data} WHERE id = {:id}`).Bind(dbx.Params{"data": string(encoded), "id": row.ID}).Execute()
		return err
	}
	encoded, err := json.Marshal(Data{Name: ev.Name, Type: ev.Type, Parent: ev.Parent, Count: 1, Names: []string{ev.Name}, Version: ev.Version, Last: last})
	if err != nil {
		return err
	}
	_, err = db.NewQuery(`INSERT INTO activity (id, created, workspace, item, actor, action, data)
		VALUES ({:id}, {:created}, {:ws}, {:item}, {:actor}, {:action}, {:data})`).
		Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "created": last, "ws": ev.Workspace, "item": ev.Item, "actor": ev.Actor, "action": ev.Action, "data": string(encoded)}).Execute()
	return err
}

// createdRow is the single "created" row of the item by the actor that is still young enough to absorb what follows, with its data.
func createdRow(db dbx.Builder, workspace, actor, item string, at time.Time) (id string, d Data, ok bool, err error) {
	var row struct {
		ID   string `db:"id"`
		Data string `db:"data"`
	}
	err = db.NewQuery(`SELECT id, COALESCE(data, '') AS data FROM activity
		WHERE workspace = {:ws} AND actor = {:actor} AND action = 'created' AND item = {:item}
		ORDER BY created DESC, id DESC LIMIT 1`).
		Bind(dbx.Params{"ws": workspace, "actor": actor, "item": item}).One(&row)
	if errors.Is(err, sql.ErrNoRows) {
		return "", d, false, nil
	}
	if err != nil {
		return "", d, false, fmt.Errorf("find created row: %w", err)
	}
	// A burst of creates belongs to its folder (its `item` is the parent), so a row found by the item's own id is a single create.
	if json.Unmarshal([]byte(row.Data), &d) != nil || d.Count != 1 || d.Last < dbTime(at.Add(-CreateAbsorb)) {
		return "", d, false, nil
	}
	return row.ID, d, true, nil
}

// createdBurst is the actor's fresh burst of creates in the folder (a row of the folder, Count above 1) whose names hold `name`, with its data and the index of that name.
func createdBurst(db dbx.Builder, workspace, actor, folder, name string, at time.Time) (id string, d Data, index int, ok bool, err error) {
	var row struct {
		ID   string `db:"id"`
		Data string `db:"data"`
	}
	err = db.NewQuery(`SELECT id, COALESCE(data, '') AS data FROM activity
		WHERE workspace = {:ws} AND actor = {:actor} AND action = 'created' AND item = {:folder}
		ORDER BY created DESC, id DESC LIMIT 1`).
		Bind(dbx.Params{"ws": workspace, "actor": actor, "folder": folder}).One(&row)
	if errors.Is(err, sql.ErrNoRows) {
		return "", d, -1, false, nil
	}
	if err != nil {
		return "", d, -1, false, fmt.Errorf("find created burst: %w", err)
	}
	if json.Unmarshal([]byte(row.Data), &d) != nil || d.Count < 2 || d.Parent != folder || d.Last < dbTime(at.Add(-CreateAbsorb)) {
		return "", d, -1, false, nil
	}
	for i, n := range d.Names {
		if n == name {
			return row.ID, d, i, true, nil
		}
	}
	return "", d, -1, false, nil
}

// renameCreated gives the actor's fresh create row of the item the new name instead of logging a rename: its own row, or its
// name in the burst of creates it was part of ("You added 2 pages", then naming the second one in its title). It says whether it did.
func renameCreated(db dbx.Builder, ev Event, at time.Time) (bool, error) {
	id, d, ok, err := createdRow(db, ev.Workspace, ev.Actor, ev.Item, at)
	if err != nil {
		return false, err
	}
	if ok {
		d.Name, d.Names = ev.Name, []string{ev.Name}
	} else {
		var index int
		id, d, index, ok, err = createdBurst(db, ev.Workspace, ev.Actor, ev.Parent, ev.From, at)
		if err != nil || !ok || ev.From == "" {
			return false, err
		}
		d.Names[index] = ev.Name
		if d.Name == ev.From {
			d.Name = ev.Name
		}
	}
	d.Last = dbTime(at)
	encoded, err := json.Marshal(d)
	if err != nil {
		return false, err
	}
	_, err = db.NewQuery(`UPDATE activity SET data = {:data} WHERE id = {:id}`).Bind(dbx.Params{"data": string(encoded), "id": id}).Execute()
	return err == nil, err
}

// CreatedRecently tells whether the actor created the item as a single event within CreateAbsorb of at, and until when edits of it still belong to that row.
func CreatedRecently(db dbx.Builder, workspace, actor, item string, at time.Time) (until time.Time, ok bool, err error) {
	_, d, ok, err := createdRow(db, workspace, actor, item, at)
	if err != nil || !ok {
		return time.Time{}, false, err
	}
	last, perr := time.Parse("2006-01-02 15:04:05.000Z", d.Last)
	if perr != nil {
		return time.Time{}, false, nil
	}
	return last.Add(CreateAbsorb), true, nil
}

// Prune deletes entries older than the retention and returns how many.
func Prune(app core.App, at time.Time) (int64, error) {
	res, err := app.DB().NewQuery(`DELETE FROM activity WHERE created < {:cutoff}`).
		Bind(dbx.Params{"cutoff": dbTime(at.Add(-Retention))}).Execute()
	if err != nil {
		return 0, fmt.Errorf("prune activity: %w", err)
	}
	return res.RowsAffected()
}
