// @file rowpage.go
// @description "Create page" for a row (step 31f): makes a `.dpage` named after the row's primary value, in the page field's folder (default: the folder that holds the base), optionally cloned from a template page, with a first block that links back to the base.
// Used by: transfer (POST /api/bases/{id}/rows/{rid}/page).
//
// The page is an ordinary, independent item. The row's cell is not written here: the caller sets it through the normal
// cell path (so it is undoable and syncs like any edit), and renaming, moving or deleting the page never touches the row.
package bases

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/types"
)

type pageRequest struct {
	Field string `json:"field"`
}

// pageFieldConfig is what a page field's config adds: the folder new pages go to and the template page to clone.
type pageFieldConfig struct {
	Folder   string `json:"folder"`
	Template string `json:"template"`
}

// CreatedPage is the page made for a row.
type CreatedPage struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func handleRowPage(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	rid := e.Request.PathValue("rid")
	var req pageRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	page, err := CreateRowPage(e.App, b, userID(e), rid, req.Field)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"page": page})
}

// CreateRowPage makes the page of a row for a page field.
func CreateRowPage(app core.App, b *Base, actor, rowID, fieldID string) (*CreatedPage, error) {
	f, ok := b.Doc.field(fieldID)
	if !ok || f.Type != TypePage {
		return nil, badRequest("field must be a page field")
	}
	rows, err := ByIDs(app, b, []string{rowID}, false)
	if err != nil || len(rows) != 1 || rows[0].Deleted != "" {
		return nil, router.NewNotFoundError("Row not found", nil)
	}
	row := rows[0]
	var cfg pageFieldConfig
	_ = json.Unmarshal(f.Config, &cfg)

	title := strings.TrimSpace(exportText(b.primaryField(), rowValue(b.primaryField(), row), false))
	if title == "" {
		title = "Untitled"
	}
	name := strings.Map(func(r rune) rune {
		if r == '/' || r == '\\' || r < 32 {
			return ' '
		}
		return r
	}, title)
	if len(name) > 120 {
		name = strings.TrimSpace(name[:120])
	}

	parent, err := pageParent(app, b, cfg.Folder)
	if err != nil {
		return nil, err
	}
	doc := rowPageDoc(b, title, rowID, templateDoc(app, b.Workspace, cfg.Template))

	col, err := app.FindCachedCollectionByNameOrId("items")
	if err != nil {
		return nil, err
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", b.Workspace)
	rec.Set("parent", parent)
	rec.Set("name", name+".dpage")
	rec.Set("type", types.TypePage)
	rec.Set("doc", doc)
	rec.Set("createdBy", actor)
	rec.Set("updatedBy", actor)
	if err := app.Save(rec); err != nil {
		return nil, fmt.Errorf("create the page of row %s: %w", rowID, err)
	}
	return &CreatedPage{ID: rec.Id, Name: rec.GetString("name")}, nil
}

func (b *Base) primaryField() FieldDef {
	if f, ok := b.Doc.field(b.Doc.PrimaryField); ok {
		return f
	}
	return FieldDef{}
}

// pageParent is the configured folder when it is a live plain folder of the workspace, else the folder holding the base.
func pageParent(app core.App, b *Base, configured string) (string, error) {
	if itemIDPattern.MatchString(configured) {
		var typ, index string
		err := app.DB().NewQuery("SELECT type, COALESCE(`index`, '') FROM items WHERE id = {:id} AND workspace = {:ws} AND deleted = ''").
			Bind(dbx.Params{"id": configured, "ws": b.Workspace}).Row(&typ, &index)
		if err == nil && typ == types.TypeFolder {
			return configured, nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return "", fmt.Errorf("check the page folder: %w", err)
		}
	}
	var parent string
	if err := app.DB().NewQuery("SELECT parent FROM items WHERE id = {:id}").Bind(dbx.Params{"id": b.ID}).Row(&parent); err != nil {
		return "", fmt.Errorf("find the folder of base %s: %w", b.ID, err)
	}
	return parent, nil
}

// templateDoc reads the document of the template page, or "" when there is none (or it is gone).
func templateDoc(app core.App, workspace, id string) string {
	if !itemIDPattern.MatchString(id) {
		return ""
	}
	var doc string
	err := app.DB().NewQuery("SELECT COALESCE(doc, '') FROM items WHERE id = {:id} AND workspace = {:ws} AND type = 'page' AND deleted = ''").
		Bind(dbx.Params{"id": id, "ws": workspace}).Row(&doc)
	if err != nil {
		return ""
	}
	return doc
}

// rowPageDoc is the page's document: a link back to the base first, then the template's blocks (shifted down) if any.
func rowPageDoc(b *Base, title, rowID, template string) string {
	blocks := map[string]any{}
	if template != "" {
		_ = json.Unmarshal([]byte(template), &blocks)
	}
	for _, v := range blocks {
		if blk, ok := v.(map[string]any); ok {
			if meta, ok := blk["meta"].(map[string]any); ok {
				if order, ok := meta["order"].(float64); ok {
					meta["order"] = order + 1
				}
			}
		}
	}
	id := "row-" + rowID
	label := "Row: " + strings.TrimSuffix(b.Name, ".dbase") + " / " + title
	blocks[id] = map[string]any{
		"id":   id,
		"type": "InternalLink",
		"value": []map[string]any{{
			"id": id + "-el", "type": "internal-link", "children": []map[string]any{{"text": ""}},
			"props": map[string]any{"nodeType": "void", "linkedId": b.ID, "taskId": "", "listId": "", "title": label},
		}},
		"meta": map[string]any{"order": 0, "depth": 0},
	}
	out, _ := json.Marshal(blocks)
	return string(out)
}
