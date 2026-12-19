// @file faces_test.go
// @description Migrations 043a and 043h: the People tables and the not-yet-named index exist after the migrations run twice, and the queries of internal/faces and the person filter of the timeline are answered from their indexes.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestFacesMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunFaces(app); err != nil {
			t.Fatal(err)
		}
		if err := migrations.RunFacesUnassignedIndex(app); err != nil {
			t.Fatal(err)
		}
	}
	for _, insert := range []string{
		`INSERT INTO face_scans (item, workspace) VALUES ('i1', 'w')`,
		`INSERT INTO face_settings (workspace) VALUES ('w')`,
		`INSERT INTO face_notices (workspace, user) VALUES ('w', 'u')`,
		`INSERT INTO people (id, workspace) VALUES ('p1', 'w')`,
		`INSERT INTO faces (id, workspace, item) VALUES ('f1', 'w', 'i1')`,
	} {
		if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
			t.Fatal(err)
		}
		if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
			t.Errorf("a second row was accepted: %s", insert)
		}
	}
	var night int
	if err := app.DB().NewQuery(`SELECT nightOnly FROM face_settings WHERE workspace = 'w'`).Row(&night); err != nil || night != 1 {
		t.Errorf("Only at night defaults to %d (%v), want on", night, err)
	}
}

func TestFacesQueryPlans(t *testing.T) {
	app := testutil.NewApp(t)
	params := dbx.Params{"ws": "w", "id": "i", "person": "p", "key": "ana", "limit": 20, "q": 0.5, "c": "2026-01-01", "i": "f"}
	for _, tc := range []struct{ name, query, index, seek string }{
		{"faces of a photo", `SELECT id FROM faces WHERE item = {:id} AND workspace = {:ws} ORDER BY x`, "idx_faces_item", "item=?"},
		{"photos of a person", `SELECT item FROM faces WHERE workspace = {:ws} AND person = {:person}`, "idx_faces_person|idx_faces_unassigned", "workspace=? AND person=?"},
		{"review queue", `SELECT id FROM faces WHERE workspace = {:ws} AND suggested != '' AND person = '' ORDER BY skipped, suggestScore DESC, id LIMIT {:limit}`, "idx_faces_person|idx_faces_unassigned", "workspace=? AND person=?"},
		{"not yet named, first page", unassignedPlan(""), "idx_faces_unassigned", "workspace=? AND person=?"},
		{"not yet named, next page", unassignedPlan(` AND (quality, created, id) < ({:q}, {:c}, {:i})`), "idx_faces_unassigned", "workspace=? AND person=?"},
		{"named people", `SELECT id FROM people WHERE workspace = {:ws} AND hidden = 0 AND nameKey != '' ORDER BY faceCount DESC, id LIMIT {:limit}`, "idx_people_list", "workspace=? AND hidden=?"},
		{"person by name", `SELECT id FROM people WHERE workspace = {:ws} AND nameKey = {:key} AND nameKey != '' LIMIT 1`, "idx_people_name", "workspace=? AND nameKey=?"},
		{"analysed photos", `SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`, "idx_face_scans_ws", "workspace=?"},
		{"timeline of a person", `SELECT id FROM items WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
			AND id IN (SELECT item FROM faces WHERE workspace = {:ws} AND person = {:person}) ORDER BY takenLocal DESC, id DESC LIMIT {:limit}`, "idx_faces_person|idx_faces_unassigned", "workspace=? AND person=?"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			plan := testutil.ExplainPlan(t, app, tc.query, params)
			found := false
			for _, index := range strings.Split(tc.index, "|") {
				found = found || strings.Contains(plan, index)
			}
			if !found || !strings.Contains(plan, tc.seek) {
				t.Errorf("expected a seek on %s (%s):\n%s", tc.index, tc.seek, plan)
			}
			if strings.Contains(tc.name, "not yet named") && strings.Contains(plan, "TEMP B-TREE") {
				t.Errorf("the list is sorted instead of read in index order:\n%s", plan)
			}
			if strings.Contains(plan, "SCAN faces") || strings.Contains(plan, "SCAN people") || strings.Contains(plan, "SCAN face_scans") {
				t.Errorf("plan scans a People table:\n%s", plan)
			}
		})
	}
}

// unassignedPlan is the page query of GET /api/faces?unassigned=1 (internal/faces/routes_unassigned.go).
func unassignedPlan(seek string) string {
	return `SELECT id, quality, created FROM faces WHERE workspace = {:ws} AND person = ''` + seek + `
		AND EXISTS (SELECT 1 FROM items WHERE items.id = faces.item AND items.deleted = '')
		ORDER BY quality DESC, created DESC, id DESC LIMIT {:limit}`
}
