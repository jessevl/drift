// @file options.go
// @description POST /api/bases/{id}/fields/{fid}/options: merges a select option into another, or deletes it, rewriting the cells that hold it.
// Used by: routes (RegisterRoutes). Contract in docs/api/bases.md.
//
// A merge gives the option's cells the other option (a multi-select keeps each option once); a delete clears them and
// keeps the option's name as the cell's text under "~<field id>", as a type conversion keeps a value that does not fit,
// so nothing is lost. The cells are rewritten in batches of 500 rows through the row write path (per-cell clock, so
// a newer edit from a device still wins), trashed rows included; then the option leaves the field's configuration.
package bases

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/patch"
	"drift/internal/types/pkg"
)

// OptionRequest is the body of the options endpoint.
type OptionRequest struct {
	Op     string `json:"op"` // merge or delete
	Option string `json:"option"`
	Into   string `json:"into,omitempty"`
}

func handleOptions(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	fid := e.Request.PathValue("fid")
	f, ok := b.Doc.field(fid)
	if !ok {
		return router.NewNotFoundError("Field not found", nil)
	}
	if f.Type != TypeSelect && f.Type != TypeMultiSelect && f.Type != TypeStatus {
		return router.NewBadRequestError("Only select, multi-select and status fields have options", nil)
	}
	var req OptionRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	n, err := rewriteOption(e.App, b, f, req, userID(e))
	if err != nil {
		if oe, ok := err.(opError); ok {
			return router.NewBadRequestError(string(oe), nil)
		}
		return err
	}
	return e.JSON(http.StatusOK, map[string]int{"rewritten": n})
}

// rewriteOption rewrites the cells that hold the option and removes it from the field. It returns how many cells changed.
func rewriteOption(app core.App, b *Base, f FieldDef, req OptionRequest, actor string) (int, error) {
	opts := f.options()
	var from *Option
	into := false
	for i := range opts {
		if opts[i].ID == req.Option {
			from = &opts[i]
		}
		if opts[i].ID == req.Into && req.Into != req.Option {
			into = true
		}
	}
	switch {
	case from == nil:
		return 0, opError("unknown option")
	case req.Op == "merge" && !into:
		return 0, opError("merge needs another option of the field to merge into")
	case req.Op != "merge" && req.Op != "delete":
		return 0, opError("op is merge or delete")
	}
	rawKey := RawPrefix + f.ID
	stamp := fmt.Sprintf("%015d:%06d:options", clock().UnixMilli(), 0)
	rewritten := 0
	lastOrder, lastID := "", ""
	for {
		var rows []dbRow
		// instr() is a cheap first sieve on the raw JSON; each candidate is decoded and checked below.
		err := app.DB().NewQuery("SELECT " + rowColumns + " FROM base_rows WHERE base = {:b} AND (`order`, id) > ({:o}, {:i}) AND instr(data, {:opt}) > 0 ORDER BY `order`, id LIMIT " + fmt.Sprint(convertBatch)).
			Bind(dbx.Params{"b": b.ID, "o": lastOrder, "i": lastID, "opt": `"` + req.Option + `"`}).All(&rows)
		if err != nil {
			return rewritten, fmt.Errorf("read rows holding option %s of %s: %w", req.Option, b.ID, err)
		}
		if len(rows) == 0 {
			break
		}
		var ops []Op
		for _, d := range rows {
			lastOrder, lastID = d.Order, d.ID
			data := decodeMap[json.RawMessage](d.Data)
			cells, ok := optionCells(f, data[f.ID], data[rawKey], from, req)
			if !ok {
				continue
			}
			for k, v := range cells {
				cells[k] = CellIn{V: v.V, HLC: stamp}
			}
			ops = append(ops, Op{Op: "set", ID: d.ID, Cells: cells})
			rewritten++
		}
		if len(ops) > 0 {
			if _, err := applyBatch(app, b, actor, ops, true); err != nil {
				return rewritten, fmt.Errorf("rewrite option %s of %s: %w", req.Option, b.ID, err)
			}
		}
	}
	return rewritten, saveOptions(app, b.ID, actor, f, req.Option)
}

// optionCells is the rewrite of one cell that may hold the option: the new value, and for a delete the kept text. ok is
// false when the cell does not hold the option.
func optionCells(f FieldDef, cell, kept json.RawMessage, from *Option, req OptionRequest) (map[string]CellIn, bool) {
	rawKey := RawPrefix + f.ID
	keep := func(cells map[string]CellIn) {
		text := from.Name
		var before string
		if json.Unmarshal(kept, &before) == nil && strings.TrimSpace(before) != "" {
			text = before + ", " + from.Name
		}
		cells[rawKey] = CellIn{V: quote(text)}
	}
	if f.Type == TypeMultiSelect {
		var ids []string
		if json.Unmarshal(cell, &ids) != nil {
			return nil, false
		}
		out := make([]string, 0, len(ids))
		held := false
		for _, id := range ids {
			if id == from.ID {
				held = true
				if req.Op == "merge" {
					id = req.Into
				} else {
					continue
				}
			}
			dup := false
			for _, o := range out {
				dup = dup || o == id
			}
			if !dup {
				out = append(out, id)
			}
		}
		if !held {
			return nil, false
		}
		cells := map[string]CellIn{}
		if len(out) == 0 {
			cells[f.ID] = CellIn{V: json.RawMessage(`null`)}
		} else {
			raw, _ := json.Marshal(out)
			cells[f.ID] = CellIn{V: raw}
		}
		if req.Op == "delete" {
			keep(cells)
		}
		return cells, true
	}
	var one string
	if json.Unmarshal(cell, &one) != nil || one != from.ID {
		return nil, false
	}
	cells := map[string]CellIn{}
	if req.Op == "merge" {
		cells[f.ID] = CellIn{V: quote(req.Into)}
	} else {
		cells[f.ID] = CellIn{V: json.RawMessage(`null`)}
		keep(cells)
	}
	return cells, true
}

// saveOptions removes an option from the field's configuration in the base document, keeping its other keys.
func saveOptions(app core.App, baseID, actor string, f FieldDef, option string) error {
	return app.RunInTransaction(func(tx core.App) error {
		rec, err := tx.FindRecordById("items", baseID)
		if err != nil {
			return fmt.Errorf("load base %s: %w", baseID, err)
		}
		var top struct {
			Fields map[string]map[string]json.RawMessage `json:"fields"`
		}
		if err := json.Unmarshal([]byte(rec.GetString("doc")), &top); err != nil || top.Fields[f.ID] == nil {
			return fmt.Errorf("read field %s of base %s: %v", f.ID, baseID, err)
		}
		def := top.Fields[f.ID]
		var cfg map[string]json.RawMessage
		if err := json.Unmarshal(def["config"], &cfg); err != nil || cfg == nil {
			cfg = map[string]json.RawMessage{}
		}
		var opts []json.RawMessage
		_ = json.Unmarshal(cfg["options"], &opts)
		kept := make([]json.RawMessage, 0, len(opts))
		for _, o := range opts {
			var head struct {
				ID string `json:"id"`
			}
			if json.Unmarshal(o, &head) == nil && head.ID == option {
				continue
			}
			kept = append(kept, o)
		}
		cfg["options"], _ = json.Marshal(kept)
		def["config"], _ = json.Marshal(cfg)
		raw, _ := json.Marshal(def)
		doc, err := patch.ApplyBaseDoc(json.RawMessage(rec.GetString("doc")), patch.BaseDocBody{Fields: map[string]json.RawMessage{f.ID: raw}})
		if err != nil {
			return err
		}
		if err := pkg.ValidateDoc("base", doc); err != nil {
			return fmt.Errorf("base document without option %s: %w", option, err)
		}
		rec.Set("doc", string(doc))
		if actor != "" {
			rec.Set("updatedBy", actor)
		}
		return tx.Save(rec)
	})
}
