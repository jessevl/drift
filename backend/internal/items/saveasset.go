// @file saveasset.go
// @description POST /api/assets/{sha}/save: "Save to drive" turns an inline asset (an image or PDF in a page) into a file item that points at the same blob.
// Used by: routes.go. Contracts are documented in docs/api/versions.md.
//
// No bytes move and the quota does not change: the new file's first version takes one more reference on the
// workspace's existing blob row. The reverse ("Make inline copy") is a client action that rewrites a document's
// reference to `asset:<sha>`, which the server's own derivation of item_assets then picks up.
package items

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/thumbs"
	"drift/internal/workspaces"
)

// saveAssetBody is the request: where the file goes and what it is called.
type saveAssetBody struct {
	Workspace string `json:"workspace"`
	Name      string `json:"name"`
	Parent    string `json:"parent"`
}

// SaveAsset creates a file item for an inline asset of the workspace. The name gets a numeric suffix when it is taken.
func SaveAsset(app core.App, workspace, parent, name, sha, actor string) (id, finalName string, err error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", "", errInvalid("A name is required")
	}
	parentID, err := ResolveParent(app, workspace, parent)
	if err != nil {
		return "", "", err
	}
	var blob blobs.Blob
	err = app.DB().NewQuery(`SELECT id, workspace, sha256, size, mime, storageKey, refCount FROM blobs b
		WHERE workspace = {:ws} AND sha256 = {:sha} AND size > 0
		AND EXISTS (SELECT 1 FROM item_assets a WHERE a.blob = b.id)`).Bind(dbx.Params{"ws": workspace, "sha": sha}).One(&blob)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", errNotFound("Asset not found")
	}
	if err != nil {
		return "", "", fmt.Errorf("load asset %s: %w", sha, err)
	}
	err = app.RunInTransaction(func(tx core.App) error {
		var err error
		id, finalName, err = CreateFile(tx, NewFile{Workspace: workspace, Parent: parentID, Name: name, Mime: blob.Mime, Actor: actor, Blob: &blob})
		return err
	})
	if err != nil {
		return "", "", err
	}
	EnqueueThumbnails(app, workspace, blob.SHA256, blob.Mime)
	return id, finalName, nil
}

// EnqueueThumbnails (re)runs the thumbnail job of a blob so that items whose current version it now is get their
// thumbnails. It does nothing when the job queue is not running.
func EnqueueThumbnails(app core.App, workspace, sha, mime string) {
	if m := jobs.Get(app); m != nil {
		_ = thumbs.Enqueue(context.Background(), m, workspace, sha, mime) // a missed thumbnail only means a placeholder tile
	}
}

func saveAsset(e *core.RequestEvent) error {
	var body saveAssetBody
	if err := e.BindBody(&body); err != nil {
		return errInvalid("Invalid request body")
	}
	sha := e.Request.PathValue("sha")
	if !blobs.SHAPattern.MatchString(sha) {
		return errNotFound("Asset not found")
	}
	workspace := body.Workspace
	if !isRootTarget(body.Parent) {
		folder, err := memberOfItem(e, body.Parent)
		if err != nil {
			return err
		}
		workspace = folder.Workspace
	}
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	id, _, err := SaveAsset(e.App, workspace, body.Parent, body.Name, sha, e.Auth.Id)
	if err != nil {
		return err
	}
	parent, err := ResolveParent(e.App, workspace, body.Parent)
	if err != nil {
		return err
	}
	notifyFolders(e.App, workspace, parent)
	list, err := listItemsByID(e.App.DB(), []string{id})
	if err != nil || len(list) == 0 {
		return router.NewApiError(http.StatusInternalServerError, "The file was created but could not be read back", nil)
	}
	return e.JSON(http.StatusCreated, map[string]any{"item": list[0]})
}
