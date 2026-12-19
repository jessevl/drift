// @file convert.go
// @description POST /api/bases/{id}/fields/{fid}/convert: a dry-run preview of changing a field's type, and the rewrite of the cells.
// Used by: routes (RegisterRoutes). Contract in docs/api/bases.md; the per-type rules are in convert_rules.go.
//
// The preview scans the base's rows by keyset and counts cells that convert, stay as they are and do not fit, with a few
// before and after samples. Applying does the same scan and writes the changed cells in batches of 500 rows through the
// row write path (per-cell clock, so a newer edit from a device still wins; calculations of dependents are recomputed),
// then saves the new field definition. Each batch is its own transaction; the conversion is written to the document
// first (`converting`, see convert_job.go) and removed with the new type, so a failure between batches leaves the field
// marked as converting and the next request or a resume job finishes it. A cell that does not fit is cleared
// and its text is kept under the row's "~<field id>" key, so nothing is lost, and a later conversion back to a text type
// restores it. Trashed rows are converted too and stay in the trash.
package bases

import (
	"bytes"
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

const (
	convertBatch  = 500
	convertSample = 5
)

// ConvertRequest is the body of the convert endpoint.
type ConvertRequest struct {
	Type   FieldType       `json:"type"`
	Config json.RawMessage `json:"config,omitempty"`
	// Apply rewrites the cells and the field; without it the request only previews.
	Apply bool `json:"apply,omitempty"`
}

// ConvertSample is one cell of the preview: its value before and after, and for a cell that does not fit, the text kept.
type ConvertSample struct {
	Row    string          `json:"row"`
	Before json.RawMessage `json:"before"`
	After  json.RawMessage `json:"after"`
	Status string          `json:"status"` // converted or failed
	Kept   string          `json:"kept,omitempty"`
}

// ConvertResult is the reply: counts over the non-empty cells and a few samples.
type ConvertResult struct {
	Field      string          `json:"field"`
	From       FieldType       `json:"from"`
	To         FieldType       `json:"to"`
	Converted  int             `json:"converted"`
	Unchanged  int             `json:"unchanged"`
	Failed     int             `json:"failed"`
	Samples    []ConvertSample `json:"samples"`
	NewOptions []string        `json:"newOptions"`
	Applied    bool            `json:"applied"`
	Rejected   int             `json:"rejected,omitempty"`
	Config     json.RawMessage `json:"config"`
}

func isEmptyCell(v json.RawMessage) bool {
	if isNull(v) {
		return true
	}
	var s string
	return json.Unmarshal(v, &s) == nil && s == ""
}

// targetConfig is the configuration the converted field starts from: the request's, else what carries over from the old
// type (the options of a choice field).
func targetConfig(from FieldDef, req ConvertRequest) (map[string]json.RawMessage, []Option, error) {
	cfg := map[string]json.RawMessage{}
	if len(req.Config) > 0 && string(req.Config) != "null" {
		if err := json.Unmarshal(req.Config, &cfg); err != nil || cfg == nil {
			return nil, nil, fmt.Errorf("config must be an object")
		}
	}
	var opts []Option
	if raw, ok := cfg["options"]; ok {
		_ = json.Unmarshal(raw, &opts)
	} else if ff, ok := familyOf(from.Type); ok && (ff == famSelect || ff == famMulti) {
		opts = from.options()
	}
	return cfg, opts, nil
}

func handleConvert(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	fid := e.Request.PathValue("fid")
	from, ok := b.Doc.field(fid)
	if !ok {
		return router.NewNotFoundError("Field not found", nil)
	}
	var req ConvertRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	if job, pending := b.Doc.Converting[fid]; pending {
		// A conversion that stopped midway can only be finished, with the target it started with.
		if req.Type != job.To {
			return router.NewApiError(http.StatusConflict, fmt.Sprintf("The field is being converted to %s; finish that first", job.To), nil)
		}
		if len(req.Config) == 0 {
			req.Config = job.Config
		}
	} else if req.Type == from.Type {
		return router.NewBadRequestError("The field already has that type", nil)
	}
	c, cfg, err := prepareConvert(from, req)
	if err != nil {
		return router.NewBadRequestError(err.Error(), nil)
	}
	res, err := runConvert(e.App, b, c, fid, cfg, req.Config, userID(e), req.Apply)
	if err != nil {
		if req.Apply {
			queueConvertResume(e.App, b.ID)
		}
		return err
	}
	return e.JSON(http.StatusOK, res)
}

// prepareConvert builds the converter for a request: the target field, its starting configuration and the rules.
func prepareConvert(from FieldDef, req ConvertRequest) (*converter, map[string]json.RawMessage, error) {
	cfg, opts, err := targetConfig(from, req)
	if err != nil {
		return nil, nil, err
	}
	to := from
	to.Type = req.Type
	if len(req.Config) > 0 {
		to.Config = req.Config
	}
	c, ok := newConverter(from, to, opts)
	if !ok {
		return nil, nil, fmt.Errorf("Converting %s to %s is not supported", from.Type, req.Type)
	}
	return c, cfg, nil
}

func runConvert(app core.App, b *Base, c *converter, fid string, cfg map[string]json.RawMessage, reqConfig json.RawMessage, actor string, apply bool) (*ConvertResult, error) {
	res := &ConvertResult{Field: fid, From: c.from.Type, To: c.to.Type, Samples: []ConvertSample{}, NewOptions: []string{}}
	rule := rules[[2]family{c.fromFam, c.toFam}]
	restoreRule := rules[[2]family{famText, c.toFam}]
	rawKey := RawPrefix + fid

	// The rewrite validates the new cells against the new type, so the batches see a base whose field already has it.
	target := *b
	target.Doc = &Doc{}
	*target.Doc = *b.Doc
	target.Doc.Fields = make(map[string]FieldDef, len(b.Doc.Fields))
	for k, v := range b.Doc.Fields {
		target.Doc.Fields[k] = v
	}
	target.Doc.Fields[fid] = c.to
	stamp := fmt.Sprintf("%015d:%06d:convert", clock().UnixMilli(), 0)

	if apply {
		// The marker goes in first: a failure from here on leaves the field converting, not half converted and unmarked.
		if err := setConverting(app, b.ID, fid, &ConvertJob{To: c.to.Type, Config: reqConfig, By: actor, Since: dbTime(clock())}); err != nil {
			return nil, err
		}
	}
	failedSamples, convertedSamples := 0, 0
	lastOrder, lastID := "", ""
	for {
		var rows []dbRow
		err := app.DB().NewQuery("SELECT " + rowColumns + " FROM base_rows WHERE base = {:b} AND (`order`, id) > ({:o}, {:i}) ORDER BY `order`, id LIMIT " + fmt.Sprint(convertBatch)).
			Bind(dbx.Params{"b": b.ID, "o": lastOrder, "i": lastID}).All(&rows)
		if err != nil {
			return nil, fmt.Errorf("read rows to convert in %s: %w", b.ID, err)
		}
		if len(rows) == 0 {
			break
		}
		var ops []Op
		for _, d := range rows {
			lastOrder, lastID = d.Order, d.ID
			data := decodeMap[json.RawMessage](d.Data)
			cell, kept := data[fid], data[rawKey]
			cells := map[string]CellIn{}
			var out json.RawMessage
			okCell, restored := false, false

			switch {
			case !isEmptyCell(cell):
				if rule != nil {
					out, okCell = rule(c, cell)
				}
			case !isEmptyCell(kept) && restoreRule != nil:
				var text string
				if json.Unmarshal(kept, &text) == nil {
					saved := c.fromFam
					c.fromFam = famText
					out, okCell = restoreRule(c, quote(text))
					c.fromFam = saved
					restored = okCell
				}
				if !okCell {
					continue
				}
			default:
				continue
			}

			switch {
			case okCell && !restored && sameJSON(out, cell):
				res.Unchanged++
				continue
			case okCell:
				res.Converted++
				cells[fid] = CellIn{V: out, HLC: stamp}
				if !isEmptyCell(kept) {
					cells[rawKey] = CellIn{V: json.RawMessage(`null`), HLC: stamp}
				}
				if convertedSamples < convertSample {
					convertedSamples++
					res.Samples = append(res.Samples, ConvertSample{Row: d.ID, Before: orNull(cell), After: out, Status: "converted"})
				}
			default:
				res.Failed++
				text, ok := c.textOf(cell)
				if !ok {
					text = strings.TrimSpace(string(cell))
				}
				cells[fid] = CellIn{V: json.RawMessage(`null`), HLC: stamp}
				cells[rawKey] = CellIn{V: quote(text), HLC: stamp}
				if failedSamples < convertSample {
					failedSamples++
					res.Samples = append(res.Samples, ConvertSample{Row: d.ID, Before: orNull(cell), After: json.RawMessage(`null`), Status: "failed", Kept: text})
				}
			}
			if apply {
				ops = append(ops, Op{Op: "set", ID: d.ID, Cells: cells})
			}
		}
		if apply && len(ops) > 0 {
			out, err := applyBatch(app, &target, actor, ops, true)
			if err != nil {
				return nil, fmt.Errorf("convert rows of %s: %w", b.ID, err)
			}
			res.Rejected += len(out.Rejected)
		}
	}

	for _, o := range c.created {
		res.NewOptions = append(res.NewOptions, o.Name)
	}
	final := finalConfig(c, cfg)
	res.Config = final
	if apply {
		if err := saveConvertedField(app, b.ID, actor, fid, c.to.Type, final); err != nil {
			return nil, err
		}
		res.Applied = true
	}
	return res, nil
}

func orNull(v json.RawMessage) json.RawMessage {
	if len(v) == 0 {
		return json.RawMessage(`null`)
	}
	return v
}

func sameJSON(a, b json.RawMessage) bool {
	var x, y bytes.Buffer
	if json.Compact(&x, a) != nil || json.Compact(&y, b) != nil {
		return false
	}
	return bytes.Equal(x.Bytes(), y.Bytes())
}

// finalConfig is the target's configuration: what the request sent (or carried over), with the choice options the
// conversion ended with, and the defaults a type needs.
func finalConfig(c *converter, cfg map[string]json.RawMessage) json.RawMessage {
	out := make(map[string]json.RawMessage, len(cfg)+1)
	for k, v := range cfg {
		out[k] = v
	}
	switch c.toFam {
	case famSelect, famMulti:
		opts := make([]Option, len(c.opts))
		copy(opts, c.opts)
		for i := range opts {
			if c.to.Type == TypeStatus && opts[i].Group == "" {
				opts[i].Group = "todo"
			}
		}
		b, _ := json.Marshal(opts)
		out["options"] = b
	default:
		delete(out, "options")
		if _, ok := out["max"]; !ok && c.to.Type == TypeRating {
			out["max"] = json.RawMessage(`5`)
		}
		if _, ok := out["format"]; !ok && c.to.Type == TypeNumber {
			out["format"] = json.RawMessage(`"number"`)
		}
	}
	b, _ := json.Marshal(out)
	return b
}

// saveConvertedField writes the field's new type and configuration into the base document, keeping its other keys.
func saveConvertedField(app core.App, baseID, actor, fid string, to FieldType, config json.RawMessage) error {
	return app.RunInTransaction(func(tx core.App) error {
		rec, err := tx.FindRecordById("items", baseID)
		if err != nil {
			return fmt.Errorf("load base %s: %w", baseID, err)
		}
		var top struct {
			Fields map[string]map[string]json.RawMessage `json:"fields"`
		}
		if err := json.Unmarshal([]byte(rec.GetString("doc")), &top); err != nil || top.Fields[fid] == nil {
			return fmt.Errorf("read field %s of base %s: %v", fid, baseID, err)
		}
		def := top.Fields[fid]
		def["type"], _ = json.Marshal(to)
		def["config"] = config
		raw, _ := json.Marshal(def)
		doc, err := patch.ApplyBaseDoc(json.RawMessage(rec.GetString("doc")), patch.BaseDocBody{Fields: map[string]json.RawMessage{fid: raw}})
		if err != nil {
			return err
		}
		if doc, err = withConverting(doc, fid, nil); err != nil {
			return err
		}
		if err := pkg.ValidateDoc("base", doc); err != nil {
			return fmt.Errorf("converted base document: %w", err)
		}
		rec.Set("doc", string(doc))
		if actor != "" {
			rec.Set("updatedBy", actor)
		}
		return tx.Save(rec)
	})
}
