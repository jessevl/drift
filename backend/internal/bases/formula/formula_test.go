// @file formula_test.go
// @description Runs the shared conformance vectors (shared/formula-vectors.json) that the TypeScript mirror also passes, plus checks of the reference extractor and of hostile input (deep nesting, huge repeats, bad patterns).
package formula

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

type vectors struct {
	Now     string                                `json:"now"`
	Fields  map[string]json.RawMessage            `json:"fields"`
	Related map[string]map[string]json.RawMessage `json:"related"`
	Cases   []struct {
		F      string          `json:"f"`
		Expect json.RawMessage `json:"expect"`
		Error  string          `json:"error"`
	} `json:"cases"`
	Types []struct {
		F      string `json:"f"`
		Expect string `json:"expect"`
	} `json:"types"`
}

// fieldValue reads a vector field: `{"$date": ...}` is a date, `{"$rows": [...]}` related rows (of the base
// "related"), anything else is plain JSON.
func fieldValue(raw json.RawMessage) Value {
	var probe map[string]json.RawMessage
	if json.Unmarshal(raw, &probe) == nil {
		if r, ok := probe["$rows"]; ok {
			var ids []string
			_ = json.Unmarshal(r, &ids)
			items := make([]Value, len(ids))
			for i, id := range ids {
				items[i] = Row("related", id)
			}
			return List(items)
		}
		if d, ok := probe["$date"]; ok {
			var s string
			if json.Unmarshal(d, &s) == nil {
				return Date(s)
			}
			var r struct{ Start, End string }
			_ = json.Unmarshal(d, &r)
			return Value{K: KDate, S: r.Start, End: r.End}
		}
	}
	return FromJSON(raw)
}

func same(a, b any) bool {
	fa, aok := a.(float64)
	fb, bok := b.(float64)
	if aok && bok {
		return math.Abs(fa-fb) < 1e-9
	}
	la, aok := a.([]any)
	lb, bok := b.([]any)
	if aok && bok {
		if len(la) != len(lb) {
			return false
		}
		for i := range la {
			if !same(la[i], lb[i]) {
				return false
			}
		}
		return true
	}
	return reflect.DeepEqual(a, b)
}

func loadVectors(t *testing.T) (vectors, func() *Env) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "shared", "formula-vectors.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	now, err := time.Parse(time.RFC3339, v.Now)
	if err != nil {
		t.Fatal(err)
	}
	fields := map[string]Value{}
	for name, r := range v.Fields {
		fields[name] = fieldValue(r)
	}
	member := func(row Value, name string) (Value, bool) {
		cells, ok := v.Related[row.S]
		if !ok || row.Base != "related" {
			return Null, false
		}
		raw, ok := cells[name]
		if !ok {
			return Null, false
		}
		return fieldValue(raw), true
	}
	return v, func() *Env {
		return &Env{Now: now, Ref: func(name string) (Value, bool) { x, ok := fields[name]; return x, ok }, Member: member}
	}
}

func TestVectors(t *testing.T) {
	v, env := loadVectors(t)
	for _, c := range v.Cases {
		got := Run(c.F, env())
		if c.Error != "" {
			if !got.IsErr() || got.Code() != c.Error {
				t.Errorf("%q: want the error %s, got %s", c.F, c.Error, got.JSON())
			}
			continue
		}
		if got.IsErr() {
			t.Errorf("%q: unexpected error %s", c.F, got.Err)
			continue
		}
		var want any
		if err := json.Unmarshal(c.Expect, &want); err != nil {
			t.Fatalf("%q: bad expectation: %v", c.F, err)
		}
		// Round-trip through JSON so numbers and lists compare as decoded values.
		enc, _ := json.Marshal(got.JSON())
		var have any
		_ = json.Unmarshal(enc, &have)
		if !same(have, want) {
			t.Errorf("%q = %s, want %s", c.F, enc, c.Expect)
		}
	}
}

func TestRefs(t *testing.T) {
	n, err := Parse(`if({A} > {B}, map({Tags}, x => x & {A}), {Odd Name})`)
	if err != nil {
		t.Fatal(err)
	}
	got := Refs(n)
	want := []string{"A", "B", "Tags", "Odd Name"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("refs = %v, want %v", got, want)
	}
}

func TestHostileInput(t *testing.T) {
	env := &Env{Now: time.Now()}
	if v := Run(strings.Repeat("(", 500)+"1"+strings.Repeat(")", 500), env); !v.IsErr() {
		t.Errorf("deep nesting should be an error, got %v", v.JSON())
	}
	if v := Run(`repeat("abc", 100000000)`, env); !v.IsErr() {
		t.Errorf("a huge repeat should be an error")
	}
	if v := Run(`regexTest("a", "(")`, env); !v.IsErr() {
		t.Errorf("a bad pattern should be an error")
	}
	if v := Run(`1 $ 2`, env); !v.IsErr() {
		t.Errorf("a stray character should be an error")
	}
}

func TestTypeVectors(t *testing.T) {
	v, _ := loadVectors(t)
	types := map[string]Type{}
	for name, r := range v.Fields {
		types[name] = TypeOfValue(fieldValue(r))
	}
	for _, c := range v.Types {
		n, err := Parse(c.F)
		if err != nil {
			t.Errorf("%q: %v", c.F, err)
			continue
		}
		got := Infer(n, func(name string) (Type, bool) { x, ok := types[name]; return x, ok })
		if got.Stored() != c.Expect {
			t.Errorf("type of %q = %s (%v), want %s", c.F, got.Stored(), got, c.Expect)
		}
	}
}

// TestManifest keeps the function library and shared/formula-functions.json in step.
func TestManifest(t *testing.T) {
	listed := map[string]bool{}
	for _, s := range Manifest {
		for _, name := range append([]string{s.Name}, s.Aliases...) {
			key := strings.ToLower(name)
			listed[key] = true
			if _, ok := functions[key]; !ok {
				t.Errorf("the manifest lists %s, which the engine does not have", name)
			}
		}
	}
	for name := range functions {
		if !listed[name] {
			t.Errorf("the engine has %s, which shared/formula-functions.json does not list", name)
		}
	}
}

func TestVolatileAndRefs(t *testing.T) {
	n, _ := Parse(`let(x, {A}, map({B}, y => y + x + Price)) + today()`)
	if got := Refs(n); !reflect.DeepEqual(got, []string{"A", "B", "Price"}) {
		t.Errorf("refs = %v", got)
	}
	if !UsesNow(n) {
		t.Error("today() makes a formula volatile")
	}
	n, _ = Parse(`{Orders}.filter(o => o.Paid).sum(o => o.Amount)`)
	if got := Refs(n); !reflect.DeepEqual(got, []string{"Orders"}) {
		t.Errorf("refs over related rows = %v", got)
	}
}

func TestTodayInZone(t *testing.T) {
	now := time.Date(2026, 10, 19, 23, 30, 0, 0, time.UTC)
	tokyo, _ := time.LoadLocation("Asia/Tokyo")
	if got := Run("today()", &Env{Now: now, Loc: tokyo}); got.S != "2026-10-20" {
		t.Errorf("today() in Tokyo = %v", got.JSON())
	}
	if got := Run("today()", &Env{Now: now}); got.S != "2026-10-19" {
		t.Errorf("today() in UTC = %v", got.JSON())
	}
	if got := Run("now()", &Env{Now: now, Loc: tokyo}); got.S != "2026-10-19T23:30" {
		t.Errorf("now() stays UTC = %v", got.JSON())
	}
}

// TypeOfValue is the type of a test vector value (what a field holding it would infer as).
func TypeOfValue(v Value) Type {
	switch v.K {
	case KNum:
		return T(TNumber)
	case KStr:
		return T(TText)
	case KBool:
		return T(TBoolean)
	case KDate:
		return T(TDate)
	case KRow:
		return T(TRow)
	case KList:
		item := ""
		for _, x := range v.L {
			k := TypeOfValue(x).Kind
			if item == "" {
				item = k
			} else if item != k {
				item = TAny
			}
		}
		return ListOf(item)
	case KNull:
		return T(TEmpty)
	}
	return T(TAny)
}
