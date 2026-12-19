// @file selection.go
// @description A selection of items as a zip written to any writer: the same archive POST /api/download/zip streams, for the "Compress" job that stores it as Archive.zip.
// Used by: internal/archive.
package export

import (
	"io"

	"ganigeorgiev.com/pocketbase/dbx"
)

// Selection is a resolved set of items to archive. Items inside another selected folder come with it.
type Selection struct {
	// Workspace and Parent say where the first selected item lives; an archive of the selection is stored next to it.
	Workspace string
	Parent    string
	plan      *zipPlan
}

// LoadSelection resolves the ids (live items of one workspace) into a Selection. The caller checks membership.
func LoadSelection(db dbx.Builder, ids []string) (*Selection, error) {
	roots, err := loadZipRoots(db, ids)
	if err != nil {
		return nil, err
	}
	first := roots[0]
	roots = withoutNested(roots)
	plan, err := planZip(db, roots)
	if err != nil {
		return nil, err
	}
	return &Selection{Workspace: first.Workspace, Parent: first.Parent, plan: plan}, nil
}

// Write writes the archive. progress, when not nil, hears how many of the selection's items are written.
func (s *Selection) Write(w io.Writer, db dbx.Builder, blobs Blobs, progress func(done, total int)) error {
	s.plan.progress = progress
	return s.plan.write(w, db, blobs, func() error { return nil })
}
