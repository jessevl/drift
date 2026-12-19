// @file shares_routes.go
// @description The member endpoints for links: create, list (per item and per person), update, revoke and delete.
// Used by: internal/server (RegisterRoutes).
//
//	POST   /api/items/{id}/shares        {expires?, password?, allowDownload, downloadLimit?, formView?} -> {share, token, url} (the token is shown once)
//	GET    /api/items/{id}/shares        the links of one item
//	GET    /api/workspaces/{id}/sharing  the links and file requests the caller made
//	PATCH  /api/shares/{id}              {expires?, password?, clearPassword?, allowDownload?, downloadLimit?, revoked?}
//	DELETE /api/shares/{id}              removes the row (revoking keeps it for the Shared view)
//
// Any member may make a link for an item they can read; only its maker or an admin may change or remove it.
// With formView, the link is a public form link to that form view of a base (url /f/<token>): no password, no downloads.
package sharing

import (
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"golang.org/x/crypto/bcrypt"

	"drift/internal/activity"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// maxPasswordBytes is bcrypt's limit.
const maxPasswordBytes = 72

// RegisterRoutes binds the member endpoints.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.POST("/api/items/{id}/shares", s.createShare).Bind(auth)
	r.GET("/api/items/{id}/shares", s.itemShares).Bind(auth)
	r.GET("/api/workspaces/{id}/sharing", s.mySharing).Bind(auth)
	r.PATCH("/api/shares/{id}", s.updateShare).Bind(auth)
	r.DELETE("/api/shares/{id}", s.deleteShare).Bind(auth)
	r.POST("/api/folders/{id}/requests", s.createRequest).Bind(auth)
	r.GET("/api/folders/{id}/requests", s.folderRequests).Bind(auth)
	r.PATCH("/api/requests/{id}", s.updateRequest).Bind(auth)
	r.DELETE("/api/requests/{id}", s.deleteRequest).Bind(auth)
}

// ShareJSON is a link as the member endpoints return it. It never holds the token or the password hash.
type ShareJSON struct {
	ID            string `json:"id"`
	Item          string `json:"item"`
	ItemName      string `json:"itemName"`
	ItemType      string `json:"itemType"`
	Created       string `json:"created"`
	CreatedBy     string `json:"createdBy"`
	Expires       string `json:"expires"`
	HasPassword   bool   `json:"hasPassword"`
	AllowDownload bool   `json:"allowDownload"`
	DownloadLimit int    `json:"downloadLimit"`
	DownloadCount int    `json:"downloadCount"`
	OpenCount     int    `json:"openCount"`
	Status        string `json:"status"`
	// FormView is set on a public form link: the form view of the base it opens.
	FormView string `json:"formView,omitempty"`
}

func (s *Service) shareJSON(row *shareRow, item *itemRow) ShareJSON {
	return ShareJSON{
		ID: row.ID, Item: row.Item, ItemName: item.Name, ItemType: item.Type, Created: row.Created, CreatedBy: row.CreatedBy,
		Expires: row.Expires, HasPassword: row.PasswordHash != "", AllowDownload: row.AllowDownload, DownloadLimit: row.DownloadLimit,
		DownloadCount: row.DownloadCount, OpenCount: row.OpenCount, Status: row.status(s.Now()), FormView: row.FormView,
	}
}

type shareBody struct {
	Expires       *string `json:"expires"`
	Password      *string `json:"password"`
	ClearPassword bool    `json:"clearPassword"`
	AllowDownload *bool   `json:"allowDownload"`
	DownloadLimit *int    `json:"downloadLimit"`
	Revoked       *bool   `json:"revoked"`
	FormView      *string `json:"formView"`
}

// parseExpires reads an optional expiry: empty means never; a time in the past is refused.
func (s *Service) parseExpires(e *core.RequestEvent, raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	t, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return "", e.BadRequestError("expires must be an RFC 3339 time", nil)
	}
	if !t.After(s.Now()) {
		return "", e.BadRequestError("expires must be in the future", nil)
	}
	return dbTime(t), nil
}

func hashPassword(e *core.RequestEvent, password string) (string, error) {
	if password == "" {
		return "", nil
	}
	if len(password) > maxPasswordBytes {
		return "", e.BadRequestError("The password can be at most 72 bytes", nil)
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", e.InternalServerError("Failed to protect the link", err)
	}
	return string(hash), nil
}

func (s *Service) createShare(e *core.RequestEvent) error {
	item, err := findItem(e.App.DB(), e.Request.PathValue("id"))
	if isNoRows(err) || (err == nil && !item.live()) {
		return e.NotFoundError("Item not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, item.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if item.Type == types.TypeAlbum {
		// An album lists photos from anywhere in the workspace; a link to it would not reach them.
		return e.BadRequestError("Albums can't be shared with a public link yet", nil)
	}
	if item.Type == types.TypeSmart {
		// A smart folder is a question, answered for whoever opens it; a link has no one to answer for.
		return e.BadRequestError("Smart folders can't be shared with a public link yet", nil)
	}
	var body shareBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	formView := ""
	if body.FormView != nil && *body.FormView != "" {
		if err := checkFormLink(e, item, *body.FormView, body); err != nil {
			return err
		}
		formView = *body.FormView
	}
	expires := ""
	if body.Expires != nil {
		if expires, err = s.parseExpires(e, *body.Expires); err != nil {
			return err
		}
	}
	password := ""
	if body.Password != nil {
		password = *body.Password
	}
	hash, err := hashPassword(e, password)
	if err != nil {
		return err
	}
	limit := 0
	if body.DownloadLimit != nil {
		if *body.DownloadLimit < 0 || *body.DownloadLimit > 1_000_000 {
			return e.BadRequestError("downloadLimit must be between 0 and 1,000,000", nil)
		}
		limit = *body.DownloadLimit
	}
	allow := (body.AllowDownload == nil || *body.AllowDownload) && formView == ""

	token, tokenHash, err := NewToken()
	if err != nil {
		return err
	}
	var id string
	err = e.App.RunInTransaction(func(tx core.App) error {
		col, err := tx.FindCachedCollectionByNameOrId("shares")
		if err != nil {
			return err
		}
		rec := core.NewRecord(col)
		rec.Set("workspace", item.Workspace)
		rec.Set("item", item.ID)
		rec.Set("tokenHash", tokenHash)
		rec.Set("expires", expires)
		rec.Set("passwordHash", hash)
		rec.Set("allowDownload", allow)
		rec.Set("downloadLimit", limit)
		rec.Set("createdBy", e.Auth.Id)
		rec.Set("formView", formView)
		if err := tx.Save(rec); err != nil {
			return err
		}
		id = rec.Id
		return activity.Record(tx.DB(), activity.Event{
			Workspace: item.Workspace, Item: item.ID, Actor: e.Auth.Id, Action: activity.Shared, Name: item.Name, Type: item.Type, Parent: item.Parent,
		})
	})
	if err != nil {
		return e.InternalServerError("Failed to create the link", err)
	}
	row, err := findShareByID(e.App.DB(), id)
	if err != nil {
		return err
	}
	url := "/s/" + token
	if formView != "" {
		url = "/f/" + token
	}
	return e.JSON(http.StatusOK, map[string]any{"share": s.shareJSON(row, item), "token": token, "url": url})
}

func (s *Service) itemShares(e *core.RequestEvent) error {
	item, err := findItem(e.App.DB(), e.Request.PathValue("id"))
	if isNoRows(err) {
		return e.NotFoundError("Item not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, item.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	var rows []shareRow
	if err := e.App.DB().NewQuery("SELECT " + shareColumns + " FROM shares WHERE item = {:item} ORDER BY created DESC").Bind(dbx.Params{"item": item.ID}).All(&rows); err != nil {
		return err
	}
	out := make([]ShareJSON, len(rows))
	for i := range rows {
		out[i] = s.shareJSON(&rows[i], item)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": out})
}

// mySharing lists the links and requests the caller made in a workspace, newest first, for the Shared view.
func (s *Service) mySharing(e *core.RequestEvent) error {
	ws := e.Request.PathValue("id")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	var shares []struct {
		shareRow
		ItemName string `db:"itemName"`
		ItemType string `db:"itemType"`
	}
	err := e.App.DB().NewQuery(`SELECT s.id, s.created, s.workspace, s.item, s.tokenHash, s.expires, s.passwordHash, s.allowDownload,
			COALESCE(s.downloadLimit, 0) AS downloadLimit, COALESCE(s.downloadCount, 0) AS downloadCount, COALESCE(s.openCount, 0) AS openCount,
			s.createdBy, s.revoked, COALESCE(s.formView, '') AS formView, i.name AS itemName, i.type AS itemType
		FROM shares s JOIN items i ON i.id = s.item
		WHERE s.workspace = {:ws} AND s.createdBy = {:user} ORDER BY s.created DESC LIMIT 500`).
		Bind(dbx.Params{"ws": ws, "user": e.Auth.Id}).All(&shares)
	if err != nil {
		return err
	}
	links := make([]ShareJSON, len(shares))
	for i := range shares {
		links[i] = s.shareJSON(&shares[i].shareRow, &itemRow{Name: shares[i].ItemName, Type: shares[i].ItemType})
	}
	var reqs []struct {
		requestRow
		FolderName string `db:"folderName"`
	}
	err = e.App.DB().NewQuery(`SELECT r.id, r.created, r.workspace, r.folder, r.tokenHash, r.title, r.message, r.expires,
			COALESCE(r.maxFileSize, 0) AS maxFileSize, r.requireName, COALESCE(r.receivedCount, 0) AS receivedCount, r.createdBy, r.revoked, i.name AS folderName
		FROM file_requests r JOIN items i ON i.id = r.folder
		WHERE r.workspace = {:ws} AND r.createdBy = {:user} ORDER BY r.created DESC LIMIT 500`).
		Bind(dbx.Params{"ws": ws, "user": e.Auth.Id}).All(&reqs)
	if err != nil {
		return err
	}
	requests := make([]RequestJSON, len(reqs))
	for i := range reqs {
		requests[i] = s.requestJSON(&reqs[i].requestRow, reqs[i].FolderName)
	}
	return e.JSON(http.StatusOK, map[string]any{"shares": links, "requests": requests})
}

// ownedShare loads a link the caller may change: its maker, or an admin of its workspace.
func ownedShare(e *core.RequestEvent) (*shareRow, *itemRow, error) {
	row, err := findShareByID(e.App.DB(), e.Request.PathValue("id"))
	if isNoRows(err) {
		return nil, nil, e.NotFoundError("Link not found", nil)
	}
	if err != nil {
		return nil, nil, err
	}
	role := workspaces.RoleAdmin
	if row.CreatedBy == e.Auth.Id {
		role = workspaces.RoleMember
	}
	if _, err := workspaces.RequireMember(e, row.Workspace, role); err != nil {
		return nil, nil, err
	}
	item, err := findItem(e.App.DB(), row.Item)
	if err != nil {
		return nil, nil, e.NotFoundError("Link not found", nil)
	}
	return row, item, nil
}

func (s *Service) updateShare(e *core.RequestEvent) error {
	row, item, err := ownedShare(e)
	if err != nil {
		return err
	}
	var body shareBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	if row.FormView != "" && ((body.Password != nil && *body.Password != "") || (body.AllowDownload != nil && *body.AllowDownload)) {
		return e.BadRequestError("A form link has no password and no downloads", nil)
	}
	if body.Expires != nil {
		if row.Expires, err = s.parseExpires(e, *body.Expires); err != nil {
			return err
		}
	}
	if body.Password != nil && *body.Password != "" {
		if row.PasswordHash, err = hashPassword(e, *body.Password); err != nil {
			return err
		}
	}
	if body.ClearPassword {
		row.PasswordHash = ""
	}
	if body.AllowDownload != nil {
		row.AllowDownload = *body.AllowDownload
	}
	if body.DownloadLimit != nil {
		if *body.DownloadLimit < 0 || *body.DownloadLimit > 1_000_000 {
			return e.BadRequestError("downloadLimit must be between 0 and 1,000,000", nil)
		}
		row.DownloadLimit = *body.DownloadLimit
	}
	if body.Revoked != nil {
		row.Revoked = *body.Revoked
	}
	_, err = e.App.DB().NewQuery(`UPDATE shares SET expires = {:expires}, passwordHash = {:pw}, allowDownload = {:allow}, downloadLimit = {:limit}, revoked = {:revoked} WHERE id = {:id}`).
		Bind(dbx.Params{"expires": row.Expires, "pw": row.PasswordHash, "allow": row.AllowDownload, "limit": row.DownloadLimit, "revoked": row.Revoked, "id": row.ID}).Execute()
	if err != nil {
		return e.InternalServerError("Failed to update the link", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"share": s.shareJSON(row, item)})
}

func (s *Service) deleteShare(e *core.RequestEvent) error {
	row, _, err := ownedShare(e)
	if err != nil {
		return err
	}
	if _, err := e.App.DB().NewQuery("DELETE FROM shares WHERE id = {:id}").Bind(dbx.Params{"id": row.ID}).Execute(); err != nil {
		return e.InternalServerError("Failed to remove the link", err)
	}
	return e.NoContent(http.StatusNoContent)
}
