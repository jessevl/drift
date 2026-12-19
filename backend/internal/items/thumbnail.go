// @file thumbnail.go
// @description PUT /api/items/{id}/thumbnail: a preview image rendered by the browser (a whiteboard's, a video's poster frame, a 3D model's picture), stored as a blob and set as the item's `thumbs.m`.
// Used by: internal/server (registerRoutes). Contract in docs/api/whiteboards.md.
//
// A whiteboard has no file version for the thumbnail job to start from, so the editor renders a PNG (Excalidraw's
// exportToBlob) after an edit pauses and sends it here. The blob is referenced through item_assets (see
// thumbnailReferences), which makes it readable to members and lets blob garbage collection remove the old picture
// once the board points at a new one. Saving the record announces the change like any other update.
package items

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/assets"
	"drift/internal/blobs"
	"drift/internal/realtime"
	"drift/internal/thumbs"
	"drift/internal/types"
)

// maxThumbnailBytes bounds the upload; a 800x600 PNG of a busy board is a few hundred kilobytes.
const maxThumbnailBytes = 2 << 20

var pngSignature = []byte("\x89PNG\r\n\x1a\n")

// RegisterThumbnailRoute binds the thumbnail endpoint, which needs the blob store.
// `analyze` (may be nil) is called with a video's blob once its poster is stored, so the analyze job can hash it.
func RegisterThumbnailRoute(r *router.Router[*core.RequestEvent], store *blobs.Store, analyze func(workspace, sha, mime string)) {
	r.PUT("/api/items/{id}/thumbnail", putThumbnail(store, analyze)).Bind(apis.RequireAuth("users"))
}

func putThumbnail(store *blobs.Store, analyze func(workspace, sha, mime string)) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		item, err := memberOfItem(e, e.Request.PathValue("id"))
		if err != nil {
			return err
		}
		if !item.live() {
			return errNotFound("Item not found")
		}
		if item.Type != types.TypeWhiteboard && item.Type != types.TypeFile {
			return errInvalid("Only whiteboards, videos and 3D models have a rendered thumbnail")
		}

		if e.Request.URL.Query().Get("strip") != "" {
			return putStrip(e, store, item)
		}
		e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, maxThumbnailBytes+1)
		body, err := io.ReadAll(e.Request.Body)
		if err != nil {
			return router.NewApiError(http.StatusRequestEntityTooLarge, "The thumbnail is larger than 2 MB", nil)
		}
		if !bytes.HasPrefix(body, pngSignature) {
			return errInvalid("The thumbnail must be a PNG image")
		}
		// The signature alone proves nothing: the picture must decode, and it is turned into the list sizes here.
		variants, err := thumbs.RenderedVariants(body)
		if err != nil {
			return errInvalid("The thumbnail is not a valid PNG image")
		}

		blob, err := store.Ingest(e.Request.Context(), item.Workspace, bytes.NewReader(body), "image/png")
		if err != nil {
			return e.InternalServerError("Failed to store the thumbnail", err)
		}

		if err := storeVariants(e.Request.Context(), e.App, blob.SHA256, variants); err != nil {
			return e.InternalServerError("Failed to store the thumbnail sizes", err)
		}

		if item.Type == types.TypeFile {
			return putFileThumbnail(e, item, blob.SHA256, analyze)
		}

		// `m` and `s` both name the PNG's hash: the blob route serves the WebP variants stored next to it.
		sizes := map[string]string{"m": blob.SHA256, "s": blob.SHA256}
		thumbsJSON, _ := json.Marshal(sizes)
		err = e.App.RunInTransaction(func(tx core.App) error {
			rec, err := tx.FindRecordById("items", item.ID)
			if err != nil {
				return errNotFound("Item not found")
			}
			if rec.GetString("thumbs") == string(thumbsJSON) {
				return nil
			}
			rec.Set("thumbs", string(thumbsJSON))
			rec.Set("updatedBy", e.Auth.Id)
			return tx.Save(rec)
		})
		if err != nil {
			return err
		}
		return e.JSON(http.StatusOK, map[string]any{"thumbs": sizes})
	}
}

// clientThumbnailKinds are the files the browser may render a picture for, because the server has no decoder for them:
// videos (a frame) and STL or 3MF models (a rendered view of the mesh).
func clientThumbnailKind(mime, name string) bool {
	ext := strings.ToLower(path.Ext(name))
	return strings.HasPrefix(mime, "video/") || ext == ".stl" || ext == ".3mf"
}

// putFileThumbnail points a file at a client-rendered picture. The server's own thumbnails win: a file that already has
// ones the browser did not make is left alone. The record is changed with SQL so `updated` stays (a poster is not an
// edit), the picture is referenced through item_assets (so garbage collection keeps it and members can read it), and
// `meta.generated` says the picture came from a client.
func putFileThumbnail(e *core.RequestEvent, item *row, sha string, analyze func(workspace, sha, mime string)) error {
	var current struct {
		Mime   string `db:"mime"`
		Name   string `db:"name"`
		Thumbs string `db:"thumbs"`
		Meta   string `db:"meta"`
	}
	if err := e.App.DB().NewQuery("SELECT mime, name, COALESCE(CAST(thumbs AS TEXT), '') AS thumbs, COALESCE(CAST(meta AS TEXT), '') AS meta FROM items WHERE id = {:id}").
		Bind(dbx.Params{"id": item.ID}).One(&current); err != nil {
		return err
	}
	if !clientThumbnailKind(current.Mime, current.Name) {
		return errInvalid("Only videos and 3D models take a rendered thumbnail")
	}
	var meta struct {
		Generated string `json:"generated"`
	}
	_ = json.Unmarshal([]byte(current.Meta), &meta)
	if current.Thumbs != "" && current.Thumbs != "{}" && current.Thumbs != "null" && meta.Generated != "client" {
		return e.JSON(http.StatusOK, map[string]any{"thumbs": json.RawMessage(current.Thumbs), "kept": true})
	}
	sizes := map[string]string{"m": sha, "s": sha}
	encoded, _ := json.Marshal(sizes)
	err := e.App.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery(`UPDATE items SET thumbs = {:thumbs}, updatedBy = {:by},
			meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '{"generated":"client"}') WHERE id = {:id}`).
			Bind(dbx.Params{"thumbs": string(encoded), "by": e.Auth.Id, "id": item.ID}).Execute(); err != nil {
			return err
		}
		return assets.Rebuild(tx, item.ID, item.Workspace, thumbnailRefs(sha), time.Now())
	})
	if err != nil {
		return e.InternalServerError("Failed to save the thumbnail", err)
	}
	TouchListings(item.Workspace, item.Parent)
	realtime.NotifyFolders(e.App, item.Workspace, item.Parent)
	if analyze != nil && strings.HasPrefix(current.Mime, "video/") {
		var videoSHA string
		if err := e.App.DB().NewQuery(`SELECT b.sha256 FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).
			Bind(dbx.Params{"id": item.ID}).Row(&videoSHA); err == nil && videoSHA != "" {
			analyze(item.Workspace, videoSHA, current.Mime)
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"thumbs": sizes})
}

// thumbnailRefs is the reference text item_assets is rebuilt from for one picture.
func thumbnailRefs(sha string) string {
	encoded, _ := json.Marshal([]string{"asset:" + sha})
	return string(encoded)
}

// storeVariants writes the WebP sizes next to the PNG's hash, where the blob route looks for `?v=s` and `?v=m`.
func storeVariants(ctx context.Context, app core.App, sha string, variants map[string][]byte) error {
	fs, err := app.NewFilesystem()
	if err != nil {
		return err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	for name, data := range variants {
		if err := fs.Upload(data, blobs.VariantKey(sha, name)); err != nil {
			return fmt.Errorf("store variant %s: %w", name, err)
		}
	}
	return nil
}
