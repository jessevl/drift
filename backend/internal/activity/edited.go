// @file edited.go
// @description Editing-session rows of the activity log: one "edited" row per person and page, extended while edits keep coming.
// Used by: internal/doclog (the page write path keeps the session in memory and calls these at most once a minute).
//
// The generic Record burst rule (60 seconds, same parent) is too coarse for editing and would attribute the row to the
// parent folder. An editing row belongs to the page itself; `created` stays the start of the session, `data.last` moves
// and `data.edits` counts saves.
package activity

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// EditSession is the row of one editing session as the caller tracks it.
type EditSession struct {
	ID    string
	Data  Data
	Start time.Time
}

// StartEdit inserts the row of a new session.
func StartEdit(db dbx.Builder, workspace, item, actor, name, itemType, parent string, at time.Time) (*EditSession, error) {
	d := Data{Name: name, Type: itemType, Parent: parent, Count: 1, Names: []string{name}, Edits: 1, Last: dbTime(at)}
	encoded, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}
	s := &EditSession{ID: core.GenerateDefaultRandomId(), Data: d, Start: at}
	_, err = db.NewQuery(`INSERT INTO activity (id, created, workspace, item, actor, action, data)
		VALUES ({:id}, {:created}, {:ws}, {:item}, {:actor}, 'edited', {:data})`).
		Bind(dbx.Params{"id": s.ID, "created": dbTime(at), "ws": workspace, "item": item, "actor": actor, "data": string(encoded)}).Execute()
	return s, err
}

// SaveEdit writes the session's current data (edit count and last edit time).
func SaveEdit(db dbx.Builder, s *EditSession) error {
	encoded, err := json.Marshal(s.Data)
	if err != nil {
		return err
	}
	_, err = db.NewQuery(`UPDATE activity SET data = {:data} WHERE id = {:id}`).Bind(dbx.Params{"data": string(encoded), "id": s.ID}).Execute()
	return err
}

// FindEdit returns the actor's latest "edited" row for the item whose last edit is not older than since: the session
// to continue after a restart. It returns nil when there is none.
func FindEdit(db dbx.Builder, workspace, actor, item string, since time.Time) (*EditSession, error) {
	var row struct {
		ID      string `db:"id"`
		Data    string `db:"data"`
		Created string `db:"created"`
	}
	err := db.NewQuery(`SELECT id, COALESCE(data, '') AS data, created FROM activity
		WHERE item = {:item} AND workspace = {:ws} AND action = 'edited' AND actor = {:actor}
		ORDER BY created DESC, id DESC LIMIT 1`).
		Bind(dbx.Params{"item": item, "ws": workspace, "actor": actor}).One(&row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var d Data
	if json.Unmarshal([]byte(row.Data), &d) != nil || d.Last < dbTime(since) {
		return nil, nil
	}
	start, _ := time.Parse("2006-01-02 15:04:05.000Z", row.Created)
	return &EditSession{ID: row.ID, Data: d, Start: start}, nil
}
