// @file access.go
// @description Who may read a blob: members of a workspace that has an item referencing it.
// Used by: routes.go and tests.
package blobs

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Readable describes the blob row that grants a user access.
type Readable struct {
	Size int64  `db:"size"`
	Mime string `db:"mime"`
}

// CanRead reports whether the user may read the blob with this hash. Knowing a hash is not enough: the user must be
// a member of a workspace whose blob row for the hash is referenced by an inline asset (item_assets), a file
// version, or a page snapshot that mentions it (doc_version_assets, so Quick Look of an old version loads its images).
// The snapshots' own bytes (doc_versions.blob) are not readable: they are served only through the versions endpoints. The returned row carries the size and type to serve.
func CanRead(app core.App, user, sha string) (*Readable, bool, error) {
	var r Readable
	err := app.DB().NewQuery(`SELECT b.size AS size, b.mime AS mime FROM blobs b
		JOIN workspace_members m ON m.workspace = b.workspace AND m.user = {:user}
		WHERE b.sha256 = {:sha}
		  AND (EXISTS (SELECT 1 FROM item_assets a WHERE a.blob = b.id) OR EXISTS (SELECT 1 FROM file_versions v WHERE v.blob = b.id)
		       OR EXISTS (SELECT 1 FROM doc_version_assets d WHERE d.blob = b.id))
		LIMIT 1`).Bind(dbx.Params{"user": user, "sha": sha}).One(&r)
	if err != nil {
		if isNoRows(err) {
			return nil, false, nil
		}
		return nil, false, err
	}
	return &r, true, nil
}
