// @file 043a_faces.go
// @description Migration 043a: People and faces. Tables `faces` (one detected or hand-drawn face: box, landmarks, score, float16 embedding, person and how it was assigned), `people` (a named person or a suggested group, its face count and the running sum of its embeddings), `face_scans` (which photo version was analysed), `face_settings` (People on or off per workspace, Pause, Only at night) and `face_notices` (members who read the one-time notice).
// Used by: internal/faces, internal/items (purge and the person filter of the timeline), internal/smart (the person field). Idempotent; there is no down migration.
//
// The "a" suffix is for parallel work. None of these tables is a PocketBase collection: face data is never synced, never
// in realtime payloads and never in the workspace export. `people.faceCount` changes by delta only. Indexes are written
// with the exact conditions the queries repeat (see plans_test.go).
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunFaces, nil)
}

// RunFaces applies migration 043a; it is idempotent (the test runs it twice).
func RunFaces(app core.App) error {
	for _, s := range []string{
		`CREATE TABLE IF NOT EXISTS faces (
			id           TEXT PRIMARY KEY,
			workspace    TEXT NOT NULL,
			item         TEXT NOT NULL,
			x            REAL NOT NULL DEFAULT 0,
			y            REAL NOT NULL DEFAULT 0,
			w            REAL NOT NULL DEFAULT 0,
			h            REAL NOT NULL DEFAULT 0,
			landmarks    TEXT NOT NULL DEFAULT '',
			score        REAL NOT NULL DEFAULT 0,
			quality      REAL NOT NULL DEFAULT 0,
			embedding    BLOB,
			person       TEXT NOT NULL DEFAULT '',
			assignedBy   TEXT NOT NULL DEFAULT '',
			suggested    TEXT NOT NULL DEFAULT '',
			suggestScore REAL NOT NULL DEFAULT 0,
			rejected     TEXT NOT NULL DEFAULT '',
			skipped      TEXT NOT NULL DEFAULT '',
			manual       INTEGER NOT NULL DEFAULT 0,
			created      TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS idx_faces_item ON faces (item)`,
		// Also the review queue: unassigned faces are person = '' (then filtered by suggested, a short list).
		`CREATE INDEX IF NOT EXISTS idx_faces_person ON faces (workspace, person)`,
		`CREATE TABLE IF NOT EXISTS people (
			id         TEXT PRIMARY KEY,
			workspace  TEXT NOT NULL,
			name       TEXT NOT NULL DEFAULT '',
			nameKey    TEXT NOT NULL DEFAULT '',
			coverFace  TEXT NOT NULL DEFAULT '',
			hidden     INTEGER NOT NULL DEFAULT 0,
			faceCount  INTEGER NOT NULL DEFAULT 0,
			centre     BLOB,
			created    TEXT NOT NULL DEFAULT '',
			updated    TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS idx_people_list ON people (workspace, hidden, faceCount)`,
		`CREATE INDEX IF NOT EXISTS idx_people_name ON people (workspace, nameKey) WHERE nameKey != ''`,
		`CREATE TABLE IF NOT EXISTS face_scans (
			item      TEXT PRIMARY KEY,
			workspace TEXT NOT NULL,
			version   TEXT NOT NULL DEFAULT '',
			step      INTEGER NOT NULL DEFAULT 0,
			faces     INTEGER NOT NULL DEFAULT 0,
			scanned   TEXT NOT NULL DEFAULT ''
		) WITHOUT ROWID`,
		`CREATE INDEX IF NOT EXISTS idx_face_scans_ws ON face_scans (workspace)`,
		`CREATE TABLE IF NOT EXISTS face_settings (
			workspace TEXT PRIMARY KEY,
			enabled   INTEGER NOT NULL DEFAULT 0,
			nightOnly INTEGER NOT NULL DEFAULT 1,
			paused    INTEGER NOT NULL DEFAULT 0,
			purging   INTEGER NOT NULL DEFAULT 0,
			newFaces  INTEGER NOT NULL DEFAULT 0,
			enabledAt TEXT NOT NULL DEFAULT '',
			updated   TEXT NOT NULL DEFAULT ''
		) WITHOUT ROWID`,
		`CREATE TABLE IF NOT EXISTS face_notices (
			workspace TEXT NOT NULL,
			user      TEXT NOT NULL,
			seen      TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (workspace, user)
		) WITHOUT ROWID`,
	} {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("migration 043a: %w", err)
		}
	}
	return nil
}
