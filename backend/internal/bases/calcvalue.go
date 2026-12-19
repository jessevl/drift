// @file calcvalue.go
// @description Configuration of the computed field types (formula, lookup, rollup, reverse relation) and the conversion of a stored cell into a formula value, which is what formulas, lookups and rollups read.
// Used by: calc (the recompute engine), the cycle check, the result types.
//
// A select reads as its option name, a multi-select as a list of names, a date as a date, a relation as the list of
// related rows (each reads as its id, and `.Field` reads its cells) and an attachment as a list of file names, so
// `{Status} = "Done"` works. A computed cell whose result type is date reads back as a date. The TypeScript twin is
// frontend/src/items/bases/formula/cells.ts; shared/formula-cell-vectors.json keeps both sides alike.
package bases

import (
	"encoding/json"
	"sort"
	"strings"

	"drift/internal/bases/formula"
)

// calcConfig is the part of a field's config the computed types read.
type calcConfig struct {
	// Formula: the expression, with field references as `{f_id}` (a field name also works).
	Expression string `json:"expression"`
	// Lookup and rollup: the relation field of this base and the field of the related rows; rollup adds the aggregate.
	Relation string `json:"relation"`
	Field    string `json:"field"`
	Agg      string `json:"agg"`
	// Rollup: a formula over the related rows' fields; only rows where it holds are rolled up (count where, sum where).
	Where string `json:"where"`
	// Relation: the base the related rows live in; a reverse relation names the forward field it mirrors.
	Target    string `json:"target"`
	ReverseOf string `json:"reverseOf"`
	// Formula, lookup, rollup: the result type the server infers and stores (number, text, boolean, date, list), and
	// whether a formula reads the clock (now(), today()) and is recomputed after midnight.
	ResultType string `json:"resultType"`
	Volatile   bool   `json:"volatile"`
}

func (f FieldDef) calc() calcConfig {
	var c calcConfig
	if len(f.Config) > 0 {
		_ = json.Unmarshal(f.Config, &c)
	}
	return c
}

// isReverse reports whether a relation field mirrors the links of a forward relation in another (or this) base. Its
// cells are computed from base_links and cannot be written.
func (f FieldDef) isReverse() bool { return f.Type == TypeRelation && f.calc().ReverseOf != "" }

// derived reports whether the server computes the field's value into `calc` (as opposed to storing a typed cell).
func (f FieldDef) derived() bool {
	switch f.Type {
	case TypeFormula, TypeLookup, TypeRollup:
		return true
	}
	return f.isReverse()
}

// refTarget turns a reference in a formula (a field id or a field name) into the live field it names.
func (d *Doc) refTarget(ref string) (FieldDef, bool) {
	if f, ok := d.field(ref); ok {
		return f, true
	}
	lower := strings.ToLower(strings.TrimSpace(ref))
	for _, id := range d.fieldIDs() {
		if f, ok := d.field(id); ok && strings.ToLower(f.Name) == lower {
			return f, true
		}
	}
	return FieldDef{}, false
}

// fieldIDs lists the document's field ids in display order, then any the order list forgot.
func (d *Doc) fieldIDs() []string {
	seen := map[string]bool{}
	var out []string
	for _, id := range d.FieldOrder {
		if _, ok := d.Fields[id]; ok && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	rest := make([]string, 0)
	for id := range d.Fields {
		if !seen[id] {
			rest = append(rest, id)
		}
	}
	sort.Strings(rest)
	return append(out, rest...)
}

// isoOf turns a stored timestamp (`2026-10-19 09:30:00.000Z`) into the date-time form formulas use.
func isoOf(stored string) string {
	if len(stored) >= 16 {
		return strings.Replace(stored[:16], " ", "T", 1)
	}
	return stored
}

// fieldInfo is a field with its configuration read once: a recompute converts thousands of cells per field.
type fieldInfo struct {
	FieldDef
	cfg     calcConfig
	reverse bool
	options map[string]string // select option id → name
}

func infoOf(f FieldDef) *fieldInfo {
	info := &fieldInfo{FieldDef: f, cfg: f.calc()}
	info.reverse = f.Type == TypeRelation && info.cfg.ReverseOf != ""
	if f.Type == TypeSelect || f.Type == TypeStatus || f.Type == TypeMultiSelect {
		info.options = map[string]string{}
		for _, o := range f.options() {
			info.options[o.ID] = o.Name
		}
	}
	return info
}

// relatedBase is the base a relation's rows live in (its own base when the target is empty).
func (f *fieldInfo) relatedBase(self string) string {
	if f.cfg.Target == "" {
		return self
	}
	return f.cfg.Target
}

// valueIn converts the stored cell of the field in a row into a formula value. `derived` holds the values already computed
// for this row (so a formula can read a rollup computed a moment ago); otherwise computed cells come from `calc`. self is
// the id of the row's base, for relations to the same base.
func (f *fieldInfo) valueIn(r *Row, derived map[string]formula.Value, self string) formula.Value {
	if v, ok := derived[f.ID]; ok {
		return v
	}
	switch f.Type {
	case TypeCreatedTime:
		return formula.Date(isoOf(r.Created))
	case TypeLastEditedTime:
		return formula.Date(isoOf(r.Updated))
	case TypeCreatedBy:
		return formula.Str(r.CreatedBy)
	case TypeLastEditedBy:
		return formula.Str(r.UpdatedBy)
	case TypeAutoNumber:
		return formula.Num(float64(r.Seq))
	case TypeFormula, TypeLookup, TypeRollup:
		return formula.FromJSONAs(r.Calc[f.ID], f.cfg.ResultType)
	}
	if f.reverse {
		return rowsOf(formula.FromJSON(r.Calc[f.ID]), f.relatedBase(self))
	}
	raw := r.Data[f.ID]
	if isNull(raw) {
		return formula.Null
	}
	switch f.Type {
	case TypeNumber, TypeRating, TypeProgress:
		var n float64
		if json.Unmarshal(raw, &n) == nil {
			return formula.Num(n)
		}
	case TypeCheckbox:
		var b bool
		if json.Unmarshal(raw, &b) == nil {
			return formula.Bool(b)
		}
	case TypeSelect, TypeStatus:
		var id string
		if json.Unmarshal(raw, &id) == nil {
			return formula.Str(f.options[id])
		}
	case TypeMultiSelect:
		var ids []string
		if json.Unmarshal(raw, &ids) == nil {
			items := make([]formula.Value, len(ids))
			for i, id := range ids {
				items[i] = formula.Str(f.options[id])
			}
			return formula.List(items)
		}
	case TypeDate:
		var s string
		if json.Unmarshal(raw, &s) == nil {
			return formula.Date(s)
		}
		var rng struct{ Start, End string }
		if json.Unmarshal(raw, &rng) == nil && rng.Start != "" {
			return formula.Value{K: formula.KDate, S: rng.Start, End: rng.End}
		}
	case TypeAttachment:
		var files []struct{ Name string }
		if json.Unmarshal(raw, &files) == nil {
			items := make([]formula.Value, len(files))
			for i, a := range files {
				items[i] = formula.Str(a.Name)
			}
			return formula.List(items)
		}
	case TypeRelation:
		var ids []string
		if json.Unmarshal(raw, &ids) == nil {
			items := make([]formula.Value, len(ids))
			for i, id := range ids {
				items[i] = formula.Row(f.relatedBase(self), id)
			}
			return formula.List(items)
		}
	case TypeItem:
		var ids []string
		if json.Unmarshal(raw, &ids) == nil {
			items := make([]formula.Value, len(ids))
			for i, id := range ids {
				items[i] = formula.Str(id)
			}
			return formula.List(items)
		}
	case TypeMember:
		var one string
		if json.Unmarshal(raw, &one) == nil {
			return formula.Str(one)
		}
		var many []string
		if json.Unmarshal(raw, &many) == nil {
			items := make([]formula.Value, len(many))
			for i, id := range many {
				items[i] = formula.Str(id)
			}
			return formula.List(items)
		}
	default:
		var s string
		if json.Unmarshal(raw, &s) == nil {
			return formula.Str(s)
		}
	}
	return formula.Null
}

// rowsOf turns a stored list of row ids (a reverse relation's calc) into related rows of a base.
func rowsOf(v formula.Value, base string) formula.Value {
	if v.K != formula.KList {
		return v
	}
	items := make([]formula.Value, len(v.L))
	for i, item := range v.L {
		items[i] = formula.Row(base, item.S)
	}
	return formula.List(items)
}

// relationIDs reads the related row ids of a relation field of a row: its cell, or its computed links when reverse.
func relationIDs(f FieldDef, r *Row) []string {
	var raw json.RawMessage
	if f.isReverse() {
		raw = r.Calc[f.ID]
	} else {
		raw = r.Data[f.ID]
	}
	var ids []string
	if !isNull(raw) {
		_ = json.Unmarshal(raw, &ids)
	}
	return ids
}
