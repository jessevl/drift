// @file faces_purge.go
// @description Purging a photo purges its faces (People): the people they belonged to lose them by delta, covers that pointed at them are cleared, suggested groups left empty go, and the scan marks of the items are dropped. Purging any item also drops what Compass worked out about it (facts, vectors, failure marks).
// Used by: deleteWhere (trash.go).
//
// Trashing a photo keeps its faces (restoring brings them back); only the purge removes them. The tables belong to
// internal/faces (migration 043a); this file only removes rows, so items does not import that package.
package items

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// purgeFaces removes the faces of the items selected by sub (a SELECT of item ids) and adjusts their people.
func purgeFaces(tx core.App, sub string, params dbx.Params) error {
	for _, q := range []string{
		// The delta is the number of the person's faces that go, read from the rows being deleted.
		`UPDATE people SET faceCount = faceCount - (SELECT COUNT(*) FROM faces f WHERE f.person = people.id AND f.item IN (` + sub + `))
			WHERE id IN (SELECT person FROM faces WHERE item IN (` + sub + `) AND person != '')`,
		`UPDATE people SET coverFace = '' WHERE coverFace IN (SELECT id FROM faces WHERE item IN (` + sub + `))`,
		`DELETE FROM people WHERE nameKey = '' AND faceCount <= 0 AND id IN (SELECT person FROM faces WHERE item IN (` + sub + `) AND person != '')`,
		`DELETE FROM faces WHERE item IN (` + sub + `)`,
		`DELETE FROM face_scans WHERE item IN (` + sub + `)`,
		// What Compass worked out about the items (migration 069) goes with them.
		`DELETE FROM ai_vectors WHERE item IN (` + sub + `)`,
		`DELETE FROM ai_done WHERE item IN (` + sub + `)`,
		`DELETE FROM ai_failures WHERE item IN (` + sub + `)`,
	} {
		if _, err := tx.DB().NewQuery(q).Bind(params).Execute(); err != nil {
			return fmt.Errorf("purge faces: %w", err)
		}
	}
	return nil
}
