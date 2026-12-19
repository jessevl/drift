// @file calctypes.go
// @description The result types of computed fields (F-1): what a formula, lookup or rollup holds (number, text, boolean, date or list), inferred from the expression and the referenced fields' types (a lookup is a list, a rollup follows its aggregate), and whether a formula reads the clock. The document hook writes both into the field's config (`resultType`, `volatile`) whenever the schema changes, so filters, sorts, groups, aggregates, hot indexes and display can treat the field like a typed one.
// Used by: the document hook (calchooks), the filter compiler, the aggregates, the volatile recompute.
//
// The TypeScript twin (frontend/src/items/bases/resultTypes.ts) infers the same types for the editor and offline use.
package bases

import (
	"bytes"
	"encoding/json"
	"strings"

	"drift/internal/bases/formula"
)

// valueTyper infers the formula types of fields across bases; other loads the document of a related base.
type valueTyper struct {
	other func(baseID string) *Doc
	seen  map[string]bool
	memo  map[string]formula.Type
}

func newValueTyper(other func(string) *Doc) *valueTyper {
	return &valueTyper{other: other, seen: map[string]bool{}, memo: map[string]formula.Type{}}
}

// typeOf is the formula type of a field's values in doc (self is the base id, "" when unknown).
func (t *valueTyper) typeOf(d *Doc, self string, f FieldDef) formula.Type {
	key := self + "/" + f.ID
	if x, ok := t.memo[key]; ok {
		return x
	}
	if t.seen[key] {
		return formula.T(formula.TAny) // a circle: the cycle check reports it
	}
	t.seen[key] = true
	x := t.compute(d, self, f)
	delete(t.seen, key)
	t.memo[key] = x
	return x
}

func (t *valueTyper) compute(d *Doc, self string, f FieldDef) formula.Type {
	c := f.calc()
	switch f.Type {
	case TypeNumber, TypeRating, TypeProgress, TypeAutoNumber:
		return formula.T(formula.TNumber)
	case TypeCheckbox:
		return formula.T(formula.TBoolean)
	case TypeDate, TypeCreatedTime, TypeLastEditedTime:
		return formula.T(formula.TDate)
	case TypeMultiSelect, TypeAttachment, TypeItem:
		return formula.ListOf(formula.TText)
	case TypeRelation:
		return formula.ListOf(formula.TRow)
	case TypeMember:
		if f.multiple() {
			return formula.ListOf(formula.TText)
		}
		return formula.T(formula.TText)
	case TypeFormula:
		n, err := formula.ParseCached(c.Expression)
		if err != nil || strings.TrimSpace(c.Expression) == "" {
			return formula.T(formula.TAny)
		}
		return formula.Infer(n, func(ref string) (formula.Type, bool) {
			target, ok := d.refTarget(ref)
			if !ok {
				return formula.Type{}, false
			}
			return t.typeOf(d, self, target), true
		})
	case TypeLookup:
		item := formula.TAny
		if td, tself := t.relatedDoc(d, self, c.Relation); td != nil {
			if tf, ok := td.field(c.Field); ok {
				x := t.typeOf(td, tself, tf)
				item = x.Kind
				if x.Kind == formula.TList {
					item = x.Item // a lookup of a list field flattens its items
				}
			}
		}
		return formula.ListOf(item)
	case TypeRollup:
		switch c.Agg {
		case "earliest", "latest":
			return formula.T(formula.TDate)
		case "join":
			return formula.T(formula.TText)
		}
		return formula.T(formula.TNumber)
	}
	return formula.T(formula.TText)
}

// relatedDoc is the document a relation field points into, with that base's id.
func (t *valueTyper) relatedDoc(d *Doc, self, relID string) (*Doc, string) {
	rel, ok := d.field(relID)
	if !ok || rel.Type != TypeRelation {
		return nil, ""
	}
	target := rel.calc().Target
	if target == "" || target == self {
		return d, self
	}
	if t.other == nil {
		return nil, ""
	}
	return t.other(target), target
}

// computedTypes lists the result type and volatility of every live computed field (formula, lookup, rollup).
func computedTypes(d *Doc, self string, other func(string) *Doc) map[string]calcConfig {
	t := newValueTyper(other)
	out := map[string]calcConfig{}
	volatile := map[string]bool{}
	var isVolatile func(f FieldDef, seen map[string]bool) bool
	isVolatile = func(f FieldDef, seen map[string]bool) bool {
		if f.Type != TypeFormula || seen[f.ID] {
			return false
		}
		if v, ok := volatile[f.ID]; ok {
			return v
		}
		seen[f.ID] = true
		n, err := formula.ParseCached(f.calc().Expression)
		v := false
		if err == nil {
			v = formula.UsesNow(n)
			for _, ref := range formula.Refs(n) {
				if target, ok := d.refTarget(ref); ok && !v {
					v = isVolatile(target, seen)
				}
			}
		}
		volatile[f.ID] = v
		return v
	}
	for _, id := range d.fieldIDs() {
		f, ok := d.field(id)
		if !ok || !(f.Type == TypeFormula || f.Type == TypeLookup || f.Type == TypeRollup) {
			continue
		}
		out[id] = calcConfig{ResultType: t.typeOf(d, self, f).Stored(), Volatile: isVolatile(f, map[string]bool{})}
	}
	return out
}

// annotateDoc writes the result types and volatility into the computed fields' configs of a stored document. It
// returns the new document and whether anything changed; everything else in the document is kept as it is.
func annotateDoc(raw, self string, other func(string) *Doc) (string, bool) {
	d, err := ParseDoc(raw)
	if err != nil || len(d.Fields) == 0 {
		return raw, false
	}
	types := computedTypes(d, self, other)
	changed := map[string]calcConfig{}
	for id, want := range types {
		c := d.Fields[id].calc()
		if c.ResultType != want.ResultType || c.Volatile != want.Volatile {
			changed[id] = want
		}
	}
	if len(changed) == 0 {
		return raw, false
	}
	var top map[string]json.RawMessage
	if json.Unmarshal([]byte(raw), &top) != nil {
		return raw, false
	}
	var fields map[string]map[string]json.RawMessage
	if json.Unmarshal(top["fields"], &fields) != nil {
		return raw, false
	}
	for id, want := range changed {
		f := fields[id]
		if f == nil {
			continue
		}
		var cfg map[string]json.RawMessage
		if c := f["config"]; len(c) > 0 && !bytes.Equal(c, []byte("null")) {
			if json.Unmarshal(c, &cfg) != nil {
				continue
			}
		}
		if cfg == nil {
			cfg = map[string]json.RawMessage{}
		}
		cfg["resultType"], _ = json.Marshal(want.ResultType)
		if want.Volatile {
			cfg["volatile"] = json.RawMessage("true")
		} else {
			delete(cfg, "volatile")
		}
		f["config"], _ = json.Marshal(cfg)
	}
	top["fields"], _ = json.Marshal(fields)
	out, err := json.Marshal(top)
	if err != nil {
		return raw, false
	}
	return string(out), true
}

// resultType is the stored result type of a computed field ("" for other fields, and for a computed field the hook has
// not annotated yet, which is then inferred).
func (d *Doc) resultType(f FieldDef) string {
	if !(f.Type == TypeFormula || f.Type == TypeLookup || f.Type == TypeRollup) {
		return ""
	}
	if rt := f.calc().ResultType; rt != "" {
		return rt
	}
	t := newValueTyper(nil)
	return t.typeOf(d, d.selfID, f).Stored()
}
