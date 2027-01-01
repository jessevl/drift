// @file store.go
// @description Rows of `faces` and `people` and the one way a face changes person: assign, which moves the face and adjusts both people's face count and embedding sum by delta, picks covers, and drops suggested groups that became empty.
// Used by: scan.go, cluster.go, routes_people.go, routes_faces.go.
package faces

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// How a face got its person.
const (
	ByAuto    = "auto"    // added to a named person by the machine, which may take it back
	ByUser    = "user"    // confirmed, named or drawn by a person: never moved by the machine again
	ByCluster = "cluster" // grouped into a suggested person, who may have been named since
)

type faceRow struct {
	ID           string  `db:"id"`
	Workspace    string  `db:"workspace"`
	Item         string  `db:"item"`
	X            float64 `db:"x"`
	Y            float64 `db:"y"`
	W            float64 `db:"w"`
	H            float64 `db:"h"`
	Score        float64 `db:"score"`
	Quality      float64 `db:"quality"`
	Embedding    []byte  `db:"embedding"`
	Person       string  `db:"person"`
	AssignedBy   string  `db:"assignedBy"`
	Suggested    string  `db:"suggested"`
	SuggestScore float64 `db:"suggestScore"`
	Rejected     string  `db:"rejected"`
	Skipped      string  `db:"skipped"`
	Manual       bool    `db:"manual"`
}

const faceColumns = `id, workspace, item, x, y, w, h, score, quality, embedding, person, assignedBy, suggested, suggestScore, rejected, skipped, manual`

func (f faceRow) embedding() (Embedding, bool) { return DecodeEmbedding(f.Embedding) }

// rejectedSet is the people this face is known not to be.
func (f faceRow) rejectedSet() map[string]bool {
	var ids []string
	_ = json.Unmarshal([]byte(f.Rejected), &ids)
	out := map[string]bool{}
	for _, id := range ids {
		out[id] = true
	}
	return out
}

type personRow struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Name      string `db:"name"`
	CoverFace string `db:"coverFace"`
	Hidden    bool   `db:"hidden"`
	FaceCount int    `db:"faceCount"`
	Centre    []byte `db:"centre"`
}

const personColumns = `id, workspace, name, coverFace, hidden, faceCount, centre`

var errNotFound = errors.New("not found")

func getFace(app core.App, workspace, id string) (faceRow, error) {
	var f faceRow
	err := app.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE id = {:id} AND workspace = {:ws}").
		Bind(dbx.Params{"id": id, "ws": workspace}).One(&f)
	if errors.Is(err, sql.ErrNoRows) {
		return f, errNotFound
	}
	return f, err
}

func facesOfItem(app core.App, workspace, item string) ([]faceRow, error) {
	var out []faceRow
	err := app.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE item = {:item} AND workspace = {:ws} ORDER BY x").
		Bind(dbx.Params{"item": item, "ws": workspace}).All(&out)
	return out, err
}

func getPerson(app core.App, workspace, id string) (personRow, error) {
	var p personRow
	err := app.DB().NewQuery("SELECT " + personColumns + " FROM people WHERE id = {:id} AND workspace = {:ws}").
		Bind(dbx.Params{"id": id, "ws": workspace}).One(&p)
	if errors.Is(err, sql.ErrNoRows) {
		return p, errNotFound
	}
	return p, err
}

// hiddenBucket is the hidden, unnamed person that holds the faces the user said are not faces (created on first use).
func hiddenBucket(tx core.App, workspace string, now time.Time) (string, error) {
	var id string
	err := tx.DB().NewQuery(`SELECT id FROM people WHERE workspace = {:ws} AND hidden = 1 AND nameKey = '' ORDER BY created, id LIMIT 1`).
		Bind(dbx.Params{"ws": workspace}).Row(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if id, err = createPerson(tx, workspace, "", now); err != nil {
		return "", err
	}
	_, err = tx.DB().NewQuery(`UPDATE people SET hidden = 1 WHERE id = {:id}`).Bind(dbx.Params{"id": id}).Execute()
	return id, err
}

// nameKey is how names are compared: trimmed, case folded.
func nameKey(name string) string { return strings.ToLower(strings.TrimSpace(name)) }

// personByName finds the person called name (ignoring case).
func personByName(app core.App, workspace, name string) (personRow, error) {
	var p personRow
	err := app.DB().NewQuery("SELECT " + personColumns + " FROM people WHERE workspace = {:ws} AND nameKey = {:key} AND nameKey != '' LIMIT 1").
		Bind(dbx.Params{"ws": workspace, "key": nameKey(name)}).One(&p)
	if errors.Is(err, sql.ErrNoRows) {
		return p, errNotFound
	}
	return p, err
}

func createPerson(tx core.App, workspace, name string, now time.Time) (string, error) {
	id := core.GenerateDefaultRandomId()
	_, err := tx.DB().NewQuery(`INSERT INTO people (id, workspace, name, nameKey, created, updated) VALUES ({:id}, {:ws}, {:name}, {:key}, {:now}, {:now})`).
		Bind(dbx.Params{"id": id, "ws": workspace, "name": strings.TrimSpace(name), "key": nameKey(name), "now": stamp(now)}).Execute()
	if err != nil {
		return "", fmt.Errorf("create person: %w", err)
	}
	return id, nil
}

// personFor returns the person called name, creating one when there is none.
func personFor(tx core.App, workspace, name string, now time.Time) (string, error) {
	if p, err := personByName(tx, workspace, name); err == nil {
		return p.ID, nil
	} else if !errors.Is(err, errNotFound) {
		return "", err
	}
	return createPerson(tx, workspace, name, now)
}

// adjust changes a person by one face: its count by delta, its embedding sum by the face's embedding (unless the
// machine added the face, see rebuildCentres), and its
// cover (a person without one takes the face; a person losing its cover face gets its best remaining one).
func adjust(tx core.App, workspace, person, by string, f faceRow, delta int) error {
	if person == "" {
		return nil
	}
	p, err := getPerson(tx, workspace, person)
	if errors.Is(err, errNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	centre := DecodeCentre(p.Centre)
	if e, ok := f.embedding(); ok && by != ByAuto {
		centre.Add(&e, float32(delta))
	}
	cover := p.CoverFace
	if delta > 0 && cover == "" {
		cover = f.ID
	}
	if delta < 0 && cover == f.ID {
		cover = ""
		var next string
		err := tx.DB().NewQuery(`SELECT id FROM faces WHERE workspace = {:ws} AND person = {:p} AND id != {:face} ORDER BY manual, quality DESC LIMIT 1`).
			Bind(dbx.Params{"ws": workspace, "p": person, "face": f.ID}).Row(&next)
		if err == nil {
			cover = next
		}
	}
	_, err = tx.DB().NewQuery(`UPDATE people SET faceCount = faceCount + {:d}, centre = {:c}, coverFace = {:cover} WHERE id = {:id}`).
		Bind(dbx.Params{"d": delta, "c": centre.Encode(), "cover": cover, "id": person}).Execute()
	if err != nil {
		return fmt.Errorf("count faces of %s: %w", person, err)
	}
	return nil
}

// assign moves a face to a person ("" for nobody), recording how. Suggestions and skips are cleared; the person a
// face leaves is not recorded as rejected here (callers that mean "not this person" add it).
func assign(tx core.App, f faceRow, person, by string) error {
	if person == f.Person && by == f.AssignedBy && f.Suggested == "" {
		return nil
	}
	if person == "" {
		by = ""
	}
	if _, err := tx.DB().NewQuery(`UPDATE faces SET person = {:p}, assignedBy = {:by}, suggested = '', suggestScore = 0, skipped = '' WHERE id = {:id}`).
		Bind(dbx.Params{"p": person, "by": by, "id": f.ID}).Execute(); err != nil {
		return fmt.Errorf("assign face %s: %w", f.ID, err)
	}
	if person == f.Person && (by == ByAuto) == (f.AssignedBy == ByAuto) {
		return nil
	}
	if err := adjust(tx, f.Workspace, f.Person, f.AssignedBy, f, -1); err != nil {
		return err
	}
	if err := adjust(tx, f.Workspace, person, by, f, 1); err != nil {
		return err
	}
	return dropIfEmptySuggestion(tx, f.Workspace, f.Person)
}

// dropIfEmptySuggestion deletes an unnamed group that has no face left.
func dropIfEmptySuggestion(tx core.App, workspace, person string) error {
	if person == "" {
		return nil
	}
	_, err := tx.DB().NewQuery(`DELETE FROM people WHERE id = {:id} AND workspace = {:ws} AND nameKey = '' AND faceCount <= 0`).
		Bind(dbx.Params{"id": person, "ws": workspace}).Execute()
	return err
}

// reject records that a face is not a person, and takes it out of that person or suggestion.
func reject(tx core.App, f faceRow, person string) error {
	set := f.rejectedSet()
	set[person] = true
	ids := make([]string, 0, len(set))
	for id := range set {
		ids = append(ids, id)
	}
	b, _ := json.Marshal(ids)
	if _, err := tx.DB().NewQuery(`UPDATE faces SET rejected = {:r} WHERE id = {:id}`).Bind(dbx.Params{"r": string(b), "id": f.ID}).Execute(); err != nil {
		return err
	}
	if f.Person == person {
		return assign(tx, f, "", "")
	}
	if f.Suggested == person {
		_, err := tx.DB().NewQuery(`UPDATE faces SET suggested = '', suggestScore = 0 WHERE id = {:id}`).Bind(dbx.Params{"id": f.ID}).Execute()
		return err
	}
	return nil
}
