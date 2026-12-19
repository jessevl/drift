// @file calc_vectors_test.go
// @description Runs the shared rollup cases (shared/formula-vectors.json, "rollups") and the cell conversion cases (shared/formula-cell-vectors.json) through the server's rollup and cell conversion (valueIn); the TypeScript twins (related.ts, cells.ts) pass the same files.
package bases

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"testing"

	"drift/internal/bases/formula"
)

// vectorValue reads a vector value: {"$date": ...} is a date, anything else plain JSON.
func vectorValue(raw json.RawMessage) formula.Value {
	var probe struct {
		Date json.RawMessage `json:"$date"`
	}
	if json.Unmarshal(raw, &probe) == nil && len(probe.Date) > 0 {
		var s string
		if json.Unmarshal(probe.Date, &s) == nil {
			return formula.Date(s)
		}
		var r struct{ Start, End string }
		_ = json.Unmarshal(probe.Date, &r)
		return formula.Value{K: formula.KDate, S: r.Start, End: r.End}
	}
	return formula.FromJSON(raw)
}

// describe writes a value in the vectors' form, so dates and related rows are told apart from text.
func describe(v formula.Value) any {
	switch v.K {
	case formula.KDate:
		if v.End != "" {
			return map[string]any{"$date": map[string]any{"start": v.S, "end": v.End}}
		}
		return map[string]any{"$date": v.S}
	case formula.KRow:
		return map[string]any{"$row": []any{v.Base, v.S}}
	case formula.KList:
		out := make([]any, len(v.L))
		for i, item := range v.L {
			out[i] = describe(item)
		}
		return out
	}
	var x any
	raw, _ := json.Marshal(v.JSON())
	_ = json.Unmarshal(raw, &x)
	return x
}

func TestRollupVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../shared/formula-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Rollups []struct {
			Agg    string            `json:"agg"`
			Values []json.RawMessage `json:"values"`
			Rows   int               `json:"rows"`
			Expect json.RawMessage   `json:"expect"`
			Error  string            `json:"error"`
		} `json:"rollups"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	for _, c := range v.Rollups {
		vals := make([]formula.Value, len(c.Values))
		for i, r := range c.Values {
			vals[i] = vectorValue(r)
		}
		got := rollup(c.Agg, vals, c.Rows)
		if c.Error != "" {
			if got.Code() != c.Error {
				t.Errorf("%s %s: want %s, got %v", c.Agg, c.Values, c.Error, got.JSON())
			}
			continue
		}
		var want any
		_ = json.Unmarshal(c.Expect, &want)
		have := got.JSON()
		if f, ok := have.(float64); ok {
			if w, ok := want.(float64); !ok || math.Abs(f-w) > 1e-9 {
				t.Errorf("%s %s = %v, want %v", c.Agg, c.Values, have, want)
			}
			continue
		}
		if !reflect.DeepEqual(have, want) {
			t.Errorf("%s %s = %v, want %v", c.Agg, c.Values, have, want)
		}
	}
}

func TestCellVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../shared/formula-cell-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Row struct {
			Row
			Base string `json:"base"`
		} `json:"row"`
		Cases []struct {
			Field  FieldDef        `json:"field"`
			Expect json.RawMessage `json:"expect"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	for _, c := range v.Cases {
		got := describe(infoOf(c.Field).valueIn(&v.Row.Row, nil, v.Row.Base))
		var want any
		_ = json.Unmarshal(c.Expect, &want)
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s (%s) = %#v, want %#v", c.Field.ID, c.Field.Type, got, want)
		}
	}
}
