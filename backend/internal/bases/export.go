// @file export.go
// @description Streams a base's rows (or a view of them) as CSV, TSV or JSON: pages of 500 by keyset cursor are written to the response as they are read, so memory stays flat at 100k rows.
// Used by: routes (GET /api/bases/{id}/export). XLSX is built in the browser, from the same pages.
//
// `values=display` writes what the grid shows (option names, "true" for a checked box, member names, the titles of
// related rows, page and item names; exportnames.go); `values=raw` writes the stored values (option ids, ISO dates, ids). `view=<id>` applies the view's filter, sorts and visible fields; without it, all
// fields and rows in the default order.
package bases

import (
	"bufio"
	"encoding/csv"
	"encoding/json"
	"io"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Export formats.
const (
	FormatCSV  = "csv"
	FormatTSV  = "tsv"
	FormatJSON = "json"
)

// ExportOptions says what to write.
type ExportOptions struct {
	Format string
	ViewID string
	Raw    bool
	Today  string
}

// exportPage is how many rows are read per query.
const exportPage = 500

// exportFields lists the fields to write: the view's visible fields in its order, or every live field in schema order.
func exportFields(b *Base, viewID string) ([]FieldDef, error) {
	var out []FieldDef
	if viewID != "" {
		raw, ok := b.Doc.view(viewID)
		if !ok {
			return nil, badRequest("unknown view")
		}
		var v struct {
			Fields []struct {
				ID     string `json:"id"`
				Hidden bool   `json:"hidden"`
			} `json:"fields"`
		}
		_ = json.Unmarshal(raw, &v)
		seen := map[string]bool{}
		hidden := map[string]bool{}
		for _, vf := range v.Fields {
			if vf.Hidden {
				hidden[vf.ID] = true
			}
		}
		// The view lists the fields it positioned; the rest follow in schema order.
		for _, vf := range v.Fields {
			if f, ok := b.Doc.field(vf.ID); ok && !vf.Hidden && !seen[vf.ID] {
				seen[vf.ID] = true
				out = append(out, f)
			}
		}
		for _, id := range b.Doc.FieldOrder {
			if f, ok := b.Doc.field(id); ok && !hidden[id] && !seen[id] {
				seen[id] = true
				out = append(out, f)
			}
		}
		return out, nil
	}
	for _, id := range b.Doc.FieldOrder {
		if f, ok := b.Doc.field(id); ok {
			out = append(out, f)
		}
	}
	return out, nil
}

// ExportRows writes the rows to w in the format.
func ExportRows(app core.App, b *Base, me string, opts ExportOptions, w io.Writer) error {
	fields, err := exportFields(b, opts.ViewID)
	if err != nil {
		return err
	}
	bw := bufio.NewWriterSize(w, 64<<10)
	var cw *csv.Writer
	jsonFirst := true
	switch opts.Format {
	case FormatCSV, FormatTSV:
		// A byte order mark makes Excel read the file as UTF-8; without it accented text is garbled on Windows.
		if _, err := bw.WriteString("\ufeff"); err != nil {
			return err
		}
		cw = csv.NewWriter(bw)
		if opts.Format == FormatTSV {
			cw.Comma = '\t'
		}
		head := make([]string, len(fields))
		for i, f := range fields {
			head[i] = f.Name
		}
		if err := cw.Write(head); err != nil {
			return err
		}
	case FormatJSON:
		if _, err := bw.WriteString("["); err != nil {
			return err
		}
	default:
		return badRequest("format must be csv, tsv or json")
	}

	var names *exportNames
	if !opts.Raw {
		names = newExportNames(app, b)
	}
	value := func(f FieldDef, row Row) json.RawMessage {
		v := exportValue(f, row, opts.Raw)
		if names != nil {
			return names.named(f, v)
		}
		return v
	}
	req := QueryRequest{ViewID: opts.ViewID, Limit: exportPage, Today: opts.Today}
	for {
		page, err := Query(app, b, me, req)
		if err != nil {
			return err
		}
		if names != nil {
			if err := names.load(fields, page.Rows); err != nil {
				return err
			}
		}
		for _, row := range page.Rows {
			if cw != nil {
				rec := make([]string, len(fields))
				for i, f := range fields {
					rec[i] = csvSafe(exportText(f, value(f, row), opts.Raw))
				}
				if err := cw.Write(rec); err != nil {
					return err
				}
				continue
			}
			obj, err := jsonObject(fields, row, opts.Raw, value)
			if err != nil {
				return err
			}
			if !jsonFirst {
				if _, err := bw.WriteString(","); err != nil {
					return err
				}
			}
			jsonFirst = false
			if _, err := bw.WriteString("\n"); err != nil {
				return err
			}
			if _, err := bw.Write(obj); err != nil {
				return err
			}
		}
		if len(page.Next) == 0 {
			break
		}
		req.After = page.Next
	}
	if cw != nil {
		cw.Flush()
		if err := cw.Error(); err != nil {
			return err
		}
	} else if _, err := bw.WriteString("\n]\n"); err != nil {
		return err
	}
	return bw.Flush()
}

// csvSafe keeps a text cell that starts like a formula from being run when the file is opened in a spreadsheet: it
// gets a leading apostrophe (the import strips it). Plain numbers, negative ones too, stay as they are.
func csvSafe(s string) string {
	if s == "" || !strings.ContainsRune("=+-@", rune(s[0])) {
		return s
	}
	if _, err := strconv.ParseFloat(s, 64); err == nil {
		return s
	}
	return "'" + s
}

// rowValue is the cell of a field: stored data, computed value or the row's own column.
func rowValue(f FieldDef, r Row) json.RawMessage {
	switch f.Type {
	case TypeCreatedTime:
		return quoted(r.Created)
	case TypeLastEditedTime:
		return quoted(r.Updated)
	case TypeCreatedBy:
		return quoted(r.CreatedBy)
	case TypeLastEditedBy:
		return quoted(r.UpdatedBy)
	}
	if f.Type.computed() || f.isReverse() {
		return r.Calc[f.ID]
	}
	return r.Data[f.ID]
}

// exportValue is rowValue, except that an empty cell shows the text a type conversion kept for it (unless the export is
// of stored values), so what the grid shows in muted text is not lost in a file.
func exportValue(f FieldDef, r Row, raw bool) json.RawMessage {
	v := rowValue(f, r)
	if raw || f.Type.computed() || f.Type.virtual() || !isEmptyCell(v) {
		return v
	}
	if kept := r.Data[RawPrefix+f.ID]; !isEmptyCell(kept) {
		return kept
	}
	return v
}

func quoted(s string) json.RawMessage {
	b, _ := json.Marshal(s)
	return b
}

func optionName(f FieldDef, id string) string {
	for _, o := range f.options() {
		if o.ID == id {
			return o.Name
		}
	}
	return id
}

// jsonObject is one row as a JSON object: keyed by field name with typed values (display), or by field id with the
// stored values (raw). The row id comes first.
func jsonObject(fields []FieldDef, r Row, raw bool, value func(FieldDef, Row) json.RawMessage) ([]byte, error) {
	var sb strings.Builder
	sb.WriteString(`{"id":`)
	id, _ := json.Marshal(r.ID)
	sb.Write(id)
	for _, f := range fields {
		v := value(f, r)
		if isNull(v) {
			continue
		}
		key := f.Name
		if raw {
			key = f.ID
		} else {
			v = displayJSON(f, v)
		}
		k, _ := json.Marshal(key)
		sb.WriteString(",")
		sb.Write(k)
		sb.WriteString(":")
		sb.Write(v)
	}
	sb.WriteString("}")
	return []byte(sb.String()), nil
}

// displayJSON keeps numbers and booleans typed and turns the rest into what the grid shows.
func displayJSON(f FieldDef, v json.RawMessage) json.RawMessage {
	switch f.Type {
	case TypeNumber, TypeRating, TypeProgress, TypeAutoNumber, TypeCheckbox:
		return v
	case TypeMultiSelect, TypeRelation, TypeItem:
		var ids []string
		if json.Unmarshal(v, &ids) == nil {
			out := make([]string, len(ids))
			for i, id := range ids {
				out[i] = id
				if f.Type == TypeMultiSelect {
					out[i] = optionName(f, id)
				}
			}
			b, _ := json.Marshal(out)
			return b
		}
	}
	return quoted(exportText(f, v, false))
}

// exportText is a cell as a text, for CSV and TSV and as the fallback of JSON.
func exportText(f FieldDef, v json.RawMessage, raw bool) string {
	if isNull(v) {
		return ""
	}
	var s string
	if json.Unmarshal(v, &s) == nil {
		if !raw && (f.Type == TypeSelect || f.Type == TypeStatus) {
			return optionName(f, s)
		}
		return s
	}
	var n float64
	if json.Unmarshal(v, &n) == nil {
		return strings.TrimSpace(string(v))
	}
	var b bool
	if json.Unmarshal(v, &b) == nil {
		if b {
			return "true"
		}
		return "false"
	}
	var ids []string
	if json.Unmarshal(v, &ids) == nil {
		if !raw && f.Type == TypeMultiSelect {
			for i, id := range ids {
				ids[i] = optionName(f, id)
			}
		}
		return strings.Join(ids, ", ")
	}
	var rng struct {
		Start string `json:"start"`
		End   string `json:"end"`
	}
	if json.Unmarshal(v, &rng) == nil && rng.Start != "" {
		if rng.End != "" {
			return rng.Start + "/" + rng.End
		}
		return rng.Start
	}
	var files []struct {
		Name string `json:"name"`
		Blob string `json:"blob"`
	}
	if json.Unmarshal(v, &files) == nil {
		names := make([]string, 0, len(files))
		for _, f := range files {
			if f.Name != "" {
				names = append(names, f.Name)
			}
		}
		return strings.Join(names, ", ")
	}
	return string(v)
}
