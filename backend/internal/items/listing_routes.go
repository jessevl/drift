// @file listing_routes.go
// @description HTTP handlers of the read side of the item tree: folder listing (with ETag and 304), per-type counts and the trash listing.
// Used by: RegisterRoutes (routes.go). Contracts are in docs/api/items.md.
package items

import (
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/workspaces"
)

// listingScope resolves the folder (or workspace root) a listing request names and checks the caller's membership.
func listingScope(e *core.RequestEvent, p *ListParams) error {
	if id := e.Request.PathValue("id"); id == "root" {
		p.Workspace = e.Request.URL.Query().Get("workspace")
		_, err := workspaces.RequireMember(e, p.Workspace, workspaces.RoleMember)
		return err
	}
	folder, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if !folder.live() || !folder.isFolder() {
		return errNotFound("Folder not found")
	}
	p.Workspace, p.Parent = folder.Workspace, folder.ID
	return nil
}

func listChildren(e *core.RequestEvent) error {
	params, err := ParseListParams(e.Request.URL.Query())
	if err != nil {
		return err
	}
	if err := listingScope(e, &params); err != nil {
		return err
	}

	// A client that holds a copy sends its validator: when nothing changed, the page is not even read.
	etag, err := ListingETag(e.App, params)
	if err != nil {
		return err
	}
	h := e.Response.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "private, no-cache")
	if matchesETag(e.Request.Header.Get("If-None-Match"), etag) {
		return e.NoContent(http.StatusNotModified)
	}

	page, err := ListChildren(e.App, params)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, page)
}

// matchesETag reports whether an If-None-Match header names the validator (weak validators compare equal).
func matchesETag(header, etag string) bool {
	for _, candidate := range strings.Split(header, ",") {
		candidate = strings.TrimPrefix(strings.TrimSpace(candidate), "W/")
		if candidate == etag || candidate == "*" {
			return true
		}
	}
	return false
}

func countChildren(e *core.RequestEvent) error {
	params, err := ParseListParams(e.Request.URL.Query())
	if err != nil {
		return err
	}
	if err := listingScope(e, &params); err != nil {
		return err
	}
	counts, err := CountChildren(e.App, params)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, counts)
}

func listTrash(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	page, err := ListTrash(e.App, q.Get("workspace"), q.Get("cursor"), q.Get("limit"), q.Get("dir"))
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, page)
}
