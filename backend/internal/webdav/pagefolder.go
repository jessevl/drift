// @file pagefolder.go
// @description Reading a page folder (a page with subpages) as the one .dpages package over WebDAV: GET, HEAD, the size and ETag of PROPFIND.
// Used by: files.go (package reads, sizes).
//
// A page folder appears in WebDAV as the single file `Budget.dpages` (docs/architecture.md, "Native files and packages"). Its package holds the
// index page and the subpages (`pages/<n>-<slug>/...`, see internal/types/pkg). A PUT needs nothing special here: it
// goes through the upload service like every other native file, which reads `.dpages` as a page folder package, and
// fs.go applies the If-Match and conflict-copy rules to it exactly as to a page. Listing already worked: the page
// folder is a file entry and its subpages stay out of PROPFIND.
package webdav

import (
	"drift/internal/export"
	"drift/internal/types/pkg"
)

// readPageFolder builds the package document of a page folder. Size and bytes both come from it, so the length a
// client is promised is the length it gets.
func (s *Server) readPageFolder(n *node) (pkg.Document, error) {
	return export.PageFolderDocumentOf(s.app.DB(), s.store, n.ID)
}
