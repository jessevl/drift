// @file requests_routes.go
// @description The member endpoints for file requests: create, list per folder, update, revoke and delete.
// Used by: shares_routes.go (RegisterRoutes), the Shared view.
//
//	POST   /api/folders/{id}/requests {title?, message?, expires?, maxFileSize?, requireName?} -> {request, token, url}
//	GET    /api/folders/{id}/requests
//	PATCH  /api/requests/{id}         {title?, message?, expires?, maxFileSize?, requireName?, revoked?}
//	DELETE /api/requests/{id}
package sharing

import (
	"net/http"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
	"drift/internal/workspaces"
)

// RequestJSON is a file request as the member endpoints return it. It never holds the token.
type RequestJSON struct {
	ID            string `json:"id"`
	Folder        string `json:"folder"`
	FolderName    string `json:"folderName"`
	Title         string `json:"title"`
	Message       string `json:"message"`
	Created       string `json:"created"`
	CreatedBy     string `json:"createdBy"`
	Expires       string `json:"expires"`
	MaxFileSize   int64  `json:"maxFileSize"`
	RequireName   bool   `json:"requireName"`
	ReceivedCount int    `json:"receivedCount"`
	Status        string `json:"status"`
}

func (s *Service) requestJSON(row *requestRow, folderName string) RequestJSON {
	return RequestJSON{
		ID: row.ID, Folder: row.Folder, FolderName: folderName, Title: row.Title, Message: row.Message, Created: row.Created,
		CreatedBy: row.CreatedBy, Expires: row.Expires, MaxFileSize: row.MaxFileSize, RequireName: row.RequireName,
		ReceivedCount: row.ReceivedCount, Status: row.status(s.Now()),
	}
}

type requestBody struct {
	Title       *string `json:"title"`
	Message     *string `json:"message"`
	Expires     *string `json:"expires"`
	MaxFileSize *int64  `json:"maxFileSize"`
	RequireName *bool   `json:"requireName"`
	Revoked     *bool   `json:"revoked"`
}

// apply copies the fields the body names into row, validating them.
func (s *Service) apply(e *core.RequestEvent, row *requestRow, body requestBody) error {
	var err error
	if body.Title != nil {
		if utf8.RuneCountInString(*body.Title) > 200 {
			return e.BadRequestError("The title can be at most 200 characters", nil)
		}
		row.Title = *body.Title
	}
	if body.Message != nil {
		if utf8.RuneCountInString(*body.Message) > 2000 {
			return e.BadRequestError("The message can be at most 2000 characters", nil)
		}
		row.Message = *body.Message
	}
	if body.Expires != nil {
		if row.Expires, err = s.parseExpires(e, *body.Expires); err != nil {
			return err
		}
	}
	if body.MaxFileSize != nil {
		if *body.MaxFileSize < 0 {
			return e.BadRequestError("maxFileSize must not be negative", nil)
		}
		row.MaxFileSize = *body.MaxFileSize
	}
	if body.RequireName != nil {
		row.RequireName = *body.RequireName
	}
	if body.Revoked != nil {
		row.Revoked = *body.Revoked
	}
	return nil
}

func (s *Service) createRequest(e *core.RequestEvent) error {
	folder, err := findItem(e.App.DB(), e.Request.PathValue("id"))
	if isNoRows(err) || (err == nil && !folder.live()) {
		return e.NotFoundError("Folder not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, folder.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if folder.Type != types.TypeFolder || folder.Index != "" {
		return e.BadRequestError("A file request needs a folder", nil)
	}
	var body requestBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	row := &requestRow{Workspace: folder.Workspace, Folder: folder.ID, CreatedBy: e.Auth.Id}
	if err := s.apply(e, row, body); err != nil {
		return err
	}
	token, tokenHash, err := NewToken()
	if err != nil {
		return err
	}
	col, err := e.App.FindCachedCollectionByNameOrId("file_requests")
	if err != nil {
		return err
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", row.Workspace)
	rec.Set("folder", row.Folder)
	rec.Set("tokenHash", tokenHash)
	rec.Set("title", row.Title)
	rec.Set("message", row.Message)
	rec.Set("expires", row.Expires)
	rec.Set("maxFileSize", row.MaxFileSize)
	rec.Set("requireName", row.RequireName)
	rec.Set("createdBy", e.Auth.Id)
	if err := e.App.Save(rec); err != nil {
		return e.InternalServerError("Failed to create the request", err)
	}
	saved, err := findRequestByID(e.App.DB(), rec.Id)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"request": s.requestJSON(saved, folder.Name), "token": token, "url": "/r/" + token})
}

func (s *Service) folderRequests(e *core.RequestEvent) error {
	folder, err := findItem(e.App.DB(), e.Request.PathValue("id"))
	if isNoRows(err) {
		return e.NotFoundError("Folder not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, folder.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	var rows []requestRow
	if err := e.App.DB().NewQuery("SELECT " + requestColumns + " FROM file_requests WHERE folder = {:f} ORDER BY created DESC").Bind(dbx.Params{"f": folder.ID}).All(&rows); err != nil {
		return err
	}
	out := make([]RequestJSON, len(rows))
	for i := range rows {
		out[i] = s.requestJSON(&rows[i], folder.Name)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": out})
}

// ownedRequest loads a request the caller may change: its maker, or an admin of its workspace.
func ownedRequest(e *core.RequestEvent) (*requestRow, *itemRow, error) {
	row, err := findRequestByID(e.App.DB(), e.Request.PathValue("id"))
	if isNoRows(err) {
		return nil, nil, e.NotFoundError("Request not found", nil)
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
	folder, err := findItem(e.App.DB(), row.Folder)
	if err != nil {
		return nil, nil, e.NotFoundError("Request not found", nil)
	}
	return row, folder, nil
}

func (s *Service) updateRequest(e *core.RequestEvent) error {
	row, folder, err := ownedRequest(e)
	if err != nil {
		return err
	}
	var body requestBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	if err := s.apply(e, row, body); err != nil {
		return err
	}
	_, err = e.App.DB().NewQuery(`UPDATE file_requests SET title = {:title}, message = {:message}, expires = {:expires}, maxFileSize = {:max}, requireName = {:name}, revoked = {:revoked} WHERE id = {:id}`).
		Bind(dbx.Params{"title": row.Title, "message": row.Message, "expires": row.Expires, "max": row.MaxFileSize, "name": row.RequireName, "revoked": row.Revoked, "id": row.ID}).Execute()
	if err != nil {
		return e.InternalServerError("Failed to update the request", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"request": s.requestJSON(row, folder.Name)})
}

func (s *Service) deleteRequest(e *core.RequestEvent) error {
	row, _, err := ownedRequest(e)
	if err != nil {
		return err
	}
	if _, err := e.App.DB().NewQuery("DELETE FROM file_requests WHERE id = {:id}").Bind(dbx.Params{"id": row.ID}).Execute(); err != nil {
		return e.InternalServerError("Failed to remove the request", err)
	}
	return e.NoContent(http.StatusNoContent)
}
