// @file repeat.go
// @description Makes sending a file twice harmless. A client that lost an answer cannot know whether the file arrived, so it names the item (or, for a replace, the version) it wants with an id of its own and sends again; the second time that id is found and nothing is stored.
// Used by: service.go, tus.go.
package uploads

import (
	"database/sql"
	"errors"
	"fmt"
	"regexp"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

var uploadID = regexp.MustCompile(`^[a-z0-9]{15}$`)

// earlier looks for what an upload with this id already made. It returns nil when there is nothing, and the id to
// use: "" when the id is malformed or belongs to something the caller did not upload here, so a chosen id neither
// tells a stranger that it exists nor stops the upload.
func (s *Service) earlier(workspace, actor, id string) (*Result, string, error) {
	if !uploadID.MatchString(id) {
		return nil, "", nil
	}
	var item struct {
		Workspace string `db:"workspace"`
		CreatedBy string `db:"createdBy"`
		Name      string `db:"name"`
		Type      string `db:"type"`
	}
	err := s.App.DB().NewQuery("SELECT workspace, createdBy, name, type FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&item)
	switch {
	case err == nil:
		if item.Workspace != workspace || item.CreatedBy != actor {
			return nil, "", nil
		}
		return &Result{Name: item.Name, Status: Created, Item: id, Type: item.Type}, id, nil
	case !errors.Is(err, sql.ErrNoRows):
		return nil, "", fmt.Errorf("look up upload %s: %w", id, err)
	}
	var version struct {
		Item      string `db:"item"`
		Workspace string `db:"workspace"`
		CreatedBy string `db:"createdBy"`
		Name      string `db:"name"`
	}
	err = s.App.DB().NewQuery(`SELECT v.item AS item, i.workspace AS workspace, COALESCE(v.createdBy, '') AS createdBy, i.name AS name
		FROM file_versions v JOIN items i ON i.id = v.item WHERE v.id = {:id}`).Bind(dbx.Params{"id": id}).One(&version)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return nil, id, nil
	case err != nil:
		return nil, "", fmt.Errorf("look up upload %s: %w", id, err)
	case version.Workspace != workspace || version.CreatedBy != actor:
		return nil, "", nil
	}
	return &Result{Name: version.Name, Status: Replaced, Item: version.Item, Type: types.TypeFile}, id, nil
}
