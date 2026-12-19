// @file public.go
// @description The public endpoints of a link, under /api/public/s/{token}: metadata, the password check, items, folder listings, bytes, downloads, zips, page bodies and page assets. No sign-in.
// Used by: internal/server (RegisterRoutes), the public share page.
//
// Every call goes through grant: rate limit by address, the token's hash, revocation, expiry, the shared item being alive,
// and the password cookie. Every item id the caller names is then checked against the shared item's subtree (`covers`):
// the id must be the item itself or have its `path` under the item's, in the same workspace, live and not hidden. Ids are only
// ever used as bound parameters of exact-match queries, so `..` and ids from other workspaces find nothing.
package sharing

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"golang.org/x/crypto/bcrypt"

	"drift/internal/activity"
	"drift/internal/export"
	"drift/internal/items"
	"drift/internal/types"
)

// RegisterPublicRoutes binds the endpoints that need no sign-in.
func (s *Service) RegisterPublicRoutes(r *router.Router[*core.RequestEvent]) {
	const base = "/api/public/s/{token}"
	r.GET(base, s.meta)
	r.POST(base+"/unlock", s.unlock)
	r.GET(base+"/items/{id}", s.itemInfo)
	r.GET(base+"/items/{id}/children", s.children)
	r.GET(base+"/items/{id}/source", s.source)
	r.GET(base+"/items/{id}/content", s.content)
	r.GET(base+"/items/{id}/download", s.download)
	r.GET(base+"/items/{id}/page", s.page)
	r.GET(base+"/items/{id}/assets/{sha}", s.asset)
	r.GET(base+"/zip", s.zip)
	r.GET("/api/public/r/{token}", s.requestMeta)
	s.registerFormRoutes(r)
}

// grant is a link that passed the checks.
type grant struct {
	share    *shareRow
	root     *itemRow
	unlocked bool
}

// setPublicHeaders keeps public answers out of caches, indexes and referrers.
func setPublicHeaders(e *core.RequestEvent) {
	h := e.Response.Header()
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("X-Content-Type-Options", "nosniff")
}

// errLocked is the answer when the link needs its password.
func errLocked(e *core.RequestEvent) error {
	e.Response.Header().Set("X-Drift-Password", "required")
	return router.NewApiError(http.StatusUnauthorized, "This link needs its password", nil)
}

// open resolves the link of the request. With lockedOK, a link that still needs its password is returned (not unlocked).
func (s *Service) open(e *core.RequestEvent, lockedOK bool) (*grant, error) {
	setPublicHeaders(e)
	if !s.Limits.IP.Allow("ip:" + e.RealIP()) {
		return nil, router.NewTooManyRequestsError("Too many requests. Please try again in a minute.", nil)
	}
	share, err := findShare(e.App.DB(), e.Request.PathValue("token"))
	if isNoRows(err) {
		return nil, errNotFound()
	}
	if err != nil {
		return nil, err
	}
	if share.FormView != "" {
		return nil, errNotFound() // a form link opens the form only (form_public.go), never the base
	}
	if share.Revoked || share.expired(s.Now()) {
		return nil, errGone()
	}
	root, err := findItem(e.App.DB(), share.Item)
	if err != nil || !root.live() {
		return nil, errGone()
	}
	g := &grant{share: share, root: root, unlocked: share.PasswordHash == "" || s.unlocked(e, share)}
	if !g.unlocked && !lockedOK {
		return nil, errLocked(e)
	}
	return g, nil
}

// scoped loads the item the request names ("root" for the shared item) and proves the link covers it.
func (s *Service) scoped(e *core.RequestEvent, g *grant) (*itemRow, error) {
	id := e.Request.PathValue("id")
	if id == "root" {
		return g.root, nil
	}
	it, err := findItem(e.App.DB(), id)
	if err != nil || !g.root.covers(it) {
		return nil, e.NotFoundError("Item not found", nil)
	}
	return it, nil
}

// PublicItem is an item as the public page sees it: no document, no paths, no user ids.
type PublicItem struct {
	ID             string          `db:"id" json:"id"`
	Type           string          `db:"type" json:"type"`
	Name           string          `db:"name" json:"name"`
	Parent         string          `db:"parent" json:"parent"`
	Size           float64         `db:"size" json:"size"`
	Mime           string          `db:"mime" json:"mime"`
	Created        string          `db:"created" json:"created"`
	Updated        string          `db:"updated" json:"updated"`
	Index          string          `db:"index" json:"index"`
	Icon           string          `db:"icon" json:"icon"`
	Color          string          `db:"color" json:"color"`
	ThumbHash      string          `db:"thumbHash" json:"thumbHash"`
	NativeCount    float64         `db:"nativeCount" json:"nativeCount"`
	LazyCount      float64         `db:"lazyCount" json:"lazyCount"`
	CurrentVersion string          `db:"currentVersion" json:"currentVersion"`
	TakenAt        string          `db:"takenAt" json:"takenAt"`
	ThumbsText     string          `db:"thumbs" json:"-"`
	Thumbs         json.RawMessage `db:"-" json:"thumbs"`
}

const publicColumns = "id, type, name, parent, size, mime, created, updated, `index`, icon, color, thumbHash, nativeCount, lazyCount, currentVersion, takenAt, COALESCE(thumbs, '') AS thumbs"

func (p *PublicItem) finish(root string) {
	p.Thumbs = json.RawMessage("null")
	if p.ThumbsText != "" && json.Valid([]byte(p.ThumbsText)) {
		p.Thumbs = json.RawMessage(p.ThumbsText)
	}
	if p.ID == root {
		p.Parent = "" // the shared item's own parent is outside the share
	}
}

type metaJSON struct {
	PasswordRequired bool        `json:"passwordRequired"`
	Item             *PublicItem `json:"item,omitempty"`
	AllowDownload    bool        `json:"allowDownload"`
	// DownloadsLeft is -1 when there is no limit.
	DownloadsLeft int    `json:"downloadsLeft"`
	Expires       string `json:"expires"`
}

func (s *Service) metaOf(e *core.RequestEvent, g *grant) (metaJSON, error) {
	if !g.unlocked {
		return metaJSON{PasswordRequired: true, DownloadsLeft: -1}, nil
	}
	var item PublicItem
	if err := e.App.DB().NewQuery("SELECT " + publicColumns + " FROM items WHERE id = {:id}").Bind(dbx.Params{"id": g.root.ID}).One(&item); err != nil {
		return metaJSON{}, err
	}
	item.finish(g.root.ID)
	left := -1
	if g.share.DownloadLimit > 0 {
		left = max(g.share.DownloadLimit-g.share.DownloadCount, 0)
	}
	return metaJSON{Item: &item, AllowDownload: g.share.AllowDownload && left != 0, DownloadsLeft: left, Expires: g.share.Expires}, nil
}

// opened counts one view of the link and logs it, combined with the other opens of the last minute.
func (s *Service) opened(e *core.RequestEvent, g *grant) {
	_, err := e.App.DB().NewQuery("UPDATE shares SET openCount = COALESCE(openCount, 0) + 1 WHERE id = {:id}").Bind(dbx.Params{"id": g.share.ID}).Execute()
	if err != nil {
		e.App.Logger().Error("count a link open", "error", err)
	}
	s.log(e, g, activity.LinkOpened)
}

func (s *Service) log(e *core.RequestEvent, g *grant, action string) {
	err := activity.Record(e.App.DB(), activity.Event{
		Workspace: g.root.Workspace, Item: g.root.ID, Action: action, Name: g.root.Name, Type: g.root.Type, Parent: g.root.ID,
	})
	if err != nil {
		e.App.Logger().Error("record link activity", "action", action, "error", err)
	}
}

func (s *Service) meta(e *core.RequestEvent) error {
	g, err := s.open(e, true)
	if err != nil {
		return err
	}
	m, err := s.metaOf(e, g)
	if err != nil {
		return err
	}
	if g.unlocked {
		s.opened(e, g)
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, m)
}

func (s *Service) unlock(e *core.RequestEvent) error {
	g, err := s.open(e, true)
	if err != nil {
		return err
	}
	if g.share.PasswordHash == "" {
		return e.NoContent(http.StatusNoContent)
	}
	key := g.share.ID + "|" + e.RealIP()
	if !s.Limits.Password.Allow(key) || !s.Limits.PasswordLink.Allow(g.share.ID) {
		return router.NewTooManyRequestsError("Too many attempts. Please try again later.", nil)
	}
	var body struct {
		Password string `json:"password"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	if bcrypt.CompareHashAndPassword([]byte(g.share.PasswordHash), []byte(body.Password)) != nil {
		return router.NewApiError(http.StatusForbidden, "That password is not right", nil)
	}
	s.setUnlockCookie(e, g.share)
	g.unlocked = true
	m, err := s.metaOf(e, g)
	if err != nil {
		return err
	}
	s.opened(e, g)
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, m)
}

type itemInfoJSON struct {
	Item      PublicItem  `json:"item"`
	Ancestors []PublicRef `json:"ancestors"`
}

// PublicRef is an ancestor in the breadcrumb: only folders from the shared item down to the item's parent.
type PublicRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func (s *Service) itemInfo(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	it, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	var item PublicItem
	if err := e.App.DB().NewQuery("SELECT " + publicColumns + " FROM items WHERE id = {:id}").Bind(dbx.Params{"id": it.ID}).One(&item); err != nil {
		return err
	}
	item.finish(g.root.ID)
	crumbs := []PublicRef{{ID: g.root.ID, Name: g.root.Name}}
	if it.ID != g.root.ID {
		// The ids between the shared item and this one, from its own path (which the scope check just validated).
		for _, id := range strings.Split(strings.TrimPrefix(it.Path, g.root.childPrefix()), "/") {
			if id == "" {
				continue
			}
			var name string
			err := e.App.DB().NewQuery("SELECT name FROM items WHERE id = {:id} AND workspace = {:ws} AND deleted = ''").Bind(dbx.Params{"id": id, "ws": g.root.Workspace}).Row(&name)
			if err == nil {
				crumbs = append(crumbs, PublicRef{ID: id, Name: name})
			}
		}
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, itemInfoJSON{Item: item, Ancestors: crumbs})
}

// Paging of folder listings.
const (
	defaultChildren = 100
	maxChildren     = 500
)

// children lists a shared folder with the same index-backed keyset paging as the app's listing (folders first, then by name).
func (s *Service) children(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	folder, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	if folder.Type != types.TypeFolder {
		return e.BadRequestError("Only a folder has children", nil)
	}
	q := e.Request.URL.Query()
	limit := defaultChildren
	if v, err := strconv.Atoi(q.Get("limit")); err == nil && v > 0 {
		limit = min(v, maxChildren)
	}
	page, err := items.ListChildren(e.App, items.ListParams{
		Workspace: folder.Workspace, Parent: folder.ID, Sort: "name", Cursor: q.Get("cursor"), Limit: limit, Shape: items.ShapeTiles,
	})
	if err != nil {
		return e.BadRequestError("Invalid cursor", err)
	}
	out := make([]PublicItem, len(page.Items))
	for i, row := range page.Items {
		out[i] = publicFromList(row, g.root.ID)
	}
	next := ""
	if page.NextCursor != nil {
		next = *page.NextCursor
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{"items": out, "next": next})
}

// publicFromList keeps the fields a visitor may see of a listed row.
func publicFromList(row items.ListItem, root string) PublicItem {
	p := PublicItem{
		ID: row.ID, Type: row.Type, Name: row.Name, Parent: row.Parent, Size: row.Size, Mime: row.Mime, Created: row.Created, Updated: row.Updated,
		Index: row.Index, Icon: row.Icon, Color: row.Color, ThumbHash: row.ThumbHash, NativeCount: row.NativeCount, LazyCount: row.LazyCount,
		CurrentVersion: row.CurrentVersion, TakenAt: row.TakenAt, ThumbsText: string(row.Thumbs),
	}
	p.finish(root)
	return p
}

// fileRow is the current version of a file.
type fileRow struct {
	SHA     string `db:"sha"`
	Mime    string `db:"mime"`
	Size    int64  `db:"size"`
	Version string `db:"version"`
	Name    string `db:"name"`
	Thumbs  string `db:"thumbs"`
}

func fileOf(e *core.RequestEvent, id string) (*fileRow, error) {
	var f fileRow
	err := e.App.DB().NewQuery(`SELECT b.sha256 AS sha, COALESCE(NULLIF(v.mime, ''), b.mime, '') AS mime, v.size AS size, v.id AS version, i.name AS name, COALESCE(CAST(i.thumbs AS TEXT), '') AS thumbs
		FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob
		WHERE i.id = {:id} AND i.type = 'file' AND i.deleted = ''`).Bind(dbx.Params{"id": id}).One(&f)
	if err == sql.ErrNoRows {
		return nil, e.NotFoundError("File not found", nil)
	}
	if err != nil {
		return nil, err
	}
	if f.Mime == "" {
		f.Mime = "application/octet-stream"
	}
	return &f, nil
}

// source is what a viewer needs: the current version's type, size and variants. The hash stays on the server.
func (s *Service) source(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	it, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	f, err := fileOf(e, it.ID)
	if err != nil {
		return err
	}
	thumbs := json.RawMessage("{}")
	if f.Thumbs != "" && json.Valid([]byte(f.Thumbs)) {
		thumbs = json.RawMessage(f.Thumbs)
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{"mime": f.Mime, "size": f.Size, "name": f.Name, "version": f.Version, "thumbs": thumbs})
}

// content streams a file's bytes inline (Range works), or a size variant with ?v=s|m|l. It does not count as a download:
// it is what a preview reads. A link with downloads turned off still previews.
func (s *Service) content(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	it, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	f, err := fileOf(e, it.ID)
	if err != nil {
		return err
	}
	if ok, err := s.Blobs.Has(f.SHA); err != nil {
		return e.InternalServerError("Failed to read storage", err)
	} else if !ok {
		return e.NotFoundError("The file's content is not available", nil)
	}
	return s.Blobs.ServeShared(e, f.SHA, e.Request.URL.Query().Get("v"), f.Name, f.Mime, false)
}

// takeDownload reserves one download of the link, or says why not. A resumed download (a Range that does not start at 0) is free.
func (s *Service) takeDownload(e *core.RequestEvent, g *grant) error {
	if !g.share.AllowDownload {
		return router.NewApiError(http.StatusForbidden, "Downloads are turned off for this link", nil)
	}
	if h := e.Request.Header.Get("Range"); h != "" && !strings.HasPrefix(h, "bytes=0-") {
		if g.share.DownloadLimit > 0 && g.share.DownloadCount >= g.share.DownloadLimit {
			return router.NewApiError(http.StatusGone, "This link has reached its download limit", nil)
		}
		return nil
	}
	// One conditional UPDATE, so two simultaneous downloads cannot both take the last one.
	res, err := e.App.DB().NewQuery(`UPDATE shares SET downloadCount = COALESCE(downloadCount, 0) + 1
		WHERE id = {:id} AND (COALESCE(downloadLimit, 0) = 0 OR COALESCE(downloadCount, 0) < downloadLimit)`).Bind(dbx.Params{"id": g.share.ID}).Execute()
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return router.NewApiError(http.StatusGone, "This link has reached its download limit", nil)
	}
	s.log(e, g, activity.DownloadedViaLink)
	return nil
}

func (s *Service) download(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	it, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	if it.Type == types.TypeFolder && it.Index == "" {
		return e.BadRequestError("Folders are downloaded as a zip", nil)
	}
	if err := s.takeDownload(e, g); err != nil {
		return err
	}
	return export.ServeShared(e, s.Blobs, it.ID)
}

// maxZipIDs bounds the items of one zip request.
const maxZipIDs = 1000

// zip streams the shared item, or the listed items inside it, as one archive.
func (s *Service) zip(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	ids := []string{g.root.ID}
	if raw := e.Request.URL.Query().Get("ids"); raw != "" {
		ids = ids[:0]
		for _, id := range strings.Split(raw, ",") {
			if id = strings.TrimSpace(id); id != "" {
				ids = append(ids, id)
			}
		}
		if len(ids) == 0 || len(ids) > maxZipIDs {
			return e.BadRequestError("Name between 1 and 1000 items", nil)
		}
	}
	for _, id := range ids {
		it, err := findItem(e.App.DB(), id)
		if err != nil || !g.root.covers(it) {
			return e.NotFoundError("Item not found", nil)
		}
	}
	if err := s.takeDownload(e, g); err != nil {
		return err
	}
	return export.ZipShared(e, s.Blobs, ids)
}

// page returns the body of a page for display. A page folder's own id answers with its index page.
func (s *Service) page(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	it, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	if it.Type == types.TypeFolder && it.Index != "" {
		if it, err = findItem(e.App.DB(), it.Index); err != nil || !g.root.covers(it) {
			return e.NotFoundError("Item not found", nil)
		}
	}
	if it.Type != types.TypePage {
		return e.BadRequestError("Only a page has a body", nil)
	}
	var doc string
	if err := e.App.DB().NewQuery("SELECT COALESCE(doc, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": it.ID}).Row(&doc); err != nil {
		return err
	}
	token := e.Request.PathValue("token")
	pageID := it.ID
	blocks := BuildBlocks(doc, pageResolver{
		Asset: func(sha string) string {
			if !pageOwnsAsset(e, pageID, sha) {
				return ""
			}
			return "/api/public/s/" + token + "/items/" + pageID + "/assets/" + sha
		},
		Item: func(id string) (EmbedJSON, bool) {
			target, err := findItem(e.App.DB(), id)
			if err != nil || !g.root.covers(target) {
				return EmbedJSON{}, false
			}
			var info struct {
				Size float64 `db:"size"`
				Mime string  `db:"mime"`
			}
			_ = e.App.DB().NewQuery("SELECT size, mime FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&info)
			return EmbedJSON{ID: id, InShare: true, Name: target.Name, Type: target.Type, Mime: info.Mime, Size: int64(info.Size)}, true
		},
	})
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{"id": it.ID, "name": it.Name, "blocks": blocks})
}

func pageOwnsAsset(e *core.RequestEvent, page, sha string) bool {
	var n int
	err := e.App.DB().NewQuery(`SELECT COUNT(*) FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:item} AND b.sha256 = {:sha}`).
		Bind(dbx.Params{"item": page, "sha": sha}).Row(&n)
	return err == nil && n > 0
}

// asset serves an image or file a shared page references, if the page owns it.
func (s *Service) asset(e *core.RequestEvent) error {
	g, err := s.open(e, false)
	if err != nil {
		return err
	}
	it, err := s.scoped(e, g)
	if err != nil {
		return err
	}
	sha := e.Request.PathValue("sha")
	if it.Type != types.TypePage || !pageOwnsAsset(e, it.ID, sha) {
		return e.NotFoundError("Asset not found", nil)
	}
	var mime string
	_ = e.App.DB().NewQuery("SELECT COALESCE(mime, '') FROM blobs WHERE sha256 = {:sha} LIMIT 1").Bind(dbx.Params{"sha": sha}).Row(&mime)
	if mime == "" {
		mime = "application/octet-stream"
	}
	if ok, err := s.Blobs.Has(sha); err != nil || !ok {
		return e.NotFoundError("Asset not found", nil)
	}
	return s.Blobs.ServeShared(e, sha, "", sha, mime, false)
}
