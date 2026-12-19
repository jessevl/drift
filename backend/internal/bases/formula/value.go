// @file value.go
// @description The values a formula works with (empty, number, text, boolean, date, list, related row, error) and how they convert to and from each other and to JSON.
// Used by: the evaluator, the functions, the base calc code.
//
// The TypeScript mirror (frontend/src/items/bases/formula/value.ts) follows the same rules; shared/formula-vectors.json
// keeps both honest. A formula never panics: an operation that cannot work returns an error value, which propagates.
package formula

import (
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Kind is the type of a value.
type Kind int

// The kinds of value.
const (
	KNull Kind = iota
	KNum
	KStr
	KBool
	KDate
	KList
	KErr
	// KRow is a related row: its id in S and its base in Base. It reads as its id, and `.Field` reads its cells.
	KRow
)

// Value is one formula value. A date is an ISO string (`YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`, UTC) in S, with End set for
// a range. A related row is its id in S and its base in Base.
type Value struct {
	K    Kind
	N    float64
	S    string
	B    bool
	L    []Value
	End  string
	Err  string
	Base string
}

// Null is the empty value.
var Null = Value{}

// Num makes a number value.
func Num(n float64) Value { return Value{K: KNum, N: n} }

// Str makes a text value.
func Str(s string) Value { return Value{K: KStr, S: s} }

// Bool makes a boolean value.
func Bool(b bool) Value { return Value{K: KBool, B: b} }

// Date makes a date value from an ISO string.
func Date(s string) Value { return Value{K: KDate, S: s} }

// List makes a list value.
func List(items []Value) Value { return Value{K: KList, L: items} }

// Row makes a related-row value.
func Row(base, id string) Value { return Value{K: KRow, S: id, Base: base} }

// Errf makes an error value.
func Errf(msg string) Value { return Value{K: KErr, Err: msg} }

// Code is the code of an error value (`#DIV/0`, `#VALUE`, ...), the part before the colon.
func (v Value) Code() string {
	if v.K != KErr {
		return ""
	}
	code, _, _ := strings.Cut(v.Err, ":")
	return strings.TrimSpace(code)
}

// IsErr reports whether the value is an error.
func (v Value) IsErr() bool { return v.K == KErr }

// IsEmpty reports whether the value is empty: nothing, empty text or an empty list.
func (v Value) IsEmpty() bool {
	return v.K == KNull || (v.K == KStr && v.S == "") || (v.K == KList && len(v.L) == 0)
}

var numberText = regexp.MustCompile(`^-?[0-9]+(\.[0-9]+)?$`)

// formatNum writes a number the way a person reads it: no exponent, no trailing zeros.
func formatNum(n float64) string {
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return ""
	}
	if n == 0 {
		return "0"
	}
	return strconv.FormatFloat(n, 'f', -1, 64)
}

// ToNum converts for arithmetic: empty is 0, a numeric text is its number, true is 1.
func (v Value) ToNum() (float64, Value) {
	switch v.K {
	case KNum:
		return v.N, Null
	case KNull:
		return 0, Null
	case KBool:
		if v.B {
			return 1, Null
		}
		return 0, Null
	case KStr:
		t := trimText(v.S)
		if t == "" {
			return 0, Null
		}
		if numberText.MatchString(t) {
			n, err := strconv.ParseFloat(t, 64)
			if err == nil {
				return n, Null
			}
		}
		return 0, Errf("#VALUE: " + v.S + " is not a number")
	case KErr:
		return 0, v
	}
	return 0, Errf("#VALUE: expected a number")
}

// ToStr converts for text functions: empty is "", a list joins with ", ".
func (v Value) ToStr() (string, Value) {
	switch v.K {
	case KNull:
		return "", Null
	case KNum:
		return formatNum(v.N), Null
	case KStr, KRow:
		return v.S, Null
	case KBool:
		if v.B {
			return "true", Null
		}
		return "false", Null
	case KDate:
		if v.End != "" {
			return v.S + " – " + v.End, Null
		}
		return v.S, Null
	case KList:
		parts := make([]string, 0, len(v.L))
		for _, item := range v.L {
			s, e := item.ToStr()
			if e.IsErr() {
				return "", e
			}
			parts = append(parts, s)
		}
		return strings.Join(parts, ", "), Null
	}
	return "", v
}

// Truthy converts for conditions: false, 0, empty text, empty and an empty list are false.
func (v Value) Truthy() bool {
	switch v.K {
	case KBool:
		return v.B
	case KNum:
		return v.N != 0
	case KStr, KDate:
		return v.S != ""
	case KList:
		return len(v.L) > 0
	case KRow:
		return true
	}
	return false
}

// Equal compares for `=`: empty equals empty text and an empty list, and nothing equals 0 and false (as `<=` sees
// it); numbers, texts, booleans and dates compare by value (a date equals a text with the same characters, a related
// row its id); lists compare element by element.
func Equal(a, b Value) bool {
	if a.IsEmpty() && b.IsEmpty() {
		return true
	}
	if a.K == KNull && (b.K == KNum || b.K == KBool) {
		a = zeroLike(b)
	}
	if b.K == KNull && (a.K == KNum || a.K == KBool) {
		b = zeroLike(a)
	}
	if (a.K == KDate || a.K == KRow) && b.K == KStr || a.K == KStr && (b.K == KDate || b.K == KRow) {
		return a.S == b.S
	}
	if a.K != b.K {
		return false
	}
	switch a.K {
	case KNum:
		return a.N == b.N
	case KStr, KDate:
		return a.S == b.S && a.End == b.End
	case KRow:
		return a.S == b.S && a.Base == b.Base
	case KBool:
		return a.B == b.B
	case KList:
		if len(a.L) != len(b.L) {
			return false
		}
		for i := range a.L {
			if !Equal(a.L[i], b.L[i]) {
				return false
			}
		}
		return true
	}
	return false
}

// Compare orders two values for `<` and sorting: numbers numerically, texts and dates by their characters, empty as 0
// or "" next to the other kind. It returns an error value for kinds that have no order.
func Compare(a, b Value) (int, Value) {
	if a.K == KErr {
		return 0, a
	}
	if b.K == KErr {
		return 0, b
	}
	if a.K == KNull && b.K != KNull {
		a = zeroLike(b)
	}
	if b.K == KNull && a.K != KNull {
		b = zeroLike(a)
	}
	switch {
	case a.K == KNull && b.K == KNull:
		return 0, Null
	case a.K == KNum && b.K == KNum:
		return cmpFloat(a.N, b.N), Null
	case textual(a.K) && textual(b.K):
		return strings.Compare(a.S, b.S), Null
	case a.K == KBool && b.K == KBool:
		return cmpFloat(boolNum(a.B), boolNum(b.B)), Null
	}
	return 0, Errf("#VALUE: these values cannot be compared")
}

// textual reports whether values of a kind order by their characters.
func textual(k Kind) bool { return k == KStr || k == KDate || k == KRow }

func zeroLike(v Value) Value {
	switch v.K {
	case KNum:
		return Num(0)
	case KBool:
		return Bool(false)
	}
	return Str("")
}

func boolNum(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

func cmpFloat(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

// JSON is the value as stored in a row's `calc`: numbers, text, booleans, lists, a date as its text (a range as
// {start, end}), and an error as {"$error": message}.
func (v Value) JSON() any {
	switch v.K {
	case KNum:
		if math.IsNaN(v.N) || math.IsInf(v.N, 0) {
			return map[string]any{"$error": "#NUM"}
		}
		return v.N
	case KStr, KRow:
		return v.S
	case KBool:
		return v.B
	case KDate:
		if v.End != "" {
			return map[string]any{"start": v.S, "end": v.End}
		}
		return v.S
	case KList:
		out := make([]any, len(v.L))
		for i, item := range v.L {
			out[i] = item.JSON()
		}
		return out
	case KErr:
		return map[string]any{"$error": v.Err}
	}
	return nil
}

// MarshalJSON writes the stored form of the value.
func (v Value) MarshalJSON() ([]byte, error) { return json.Marshal(v.JSON()) }

// FromJSON reads a stored calc value back (the inverse of JSON). A text stays text: only a field's type makes a date
// (see FromJSONAs).
func FromJSON(raw json.RawMessage) Value {
	var x any
	if len(raw) == 0 || json.Unmarshal(raw, &x) != nil {
		return Null
	}
	return fromAny(x)
}

func fromAny(x any) Value {
	switch t := x.(type) {
	case nil:
		return Null
	case float64:
		return Num(t)
	case string:
		return Str(t)
	case bool:
		return Bool(t)
	case []any:
		items := make([]Value, len(t))
		for i, item := range t {
			items[i] = fromAny(item)
		}
		return List(items)
	case map[string]any:
		if msg, ok := t["$error"].(string); ok {
			return Errf(msg)
		}
		if s, ok := t["start"].(string); ok {
			end, _ := t["end"].(string)
			return Value{K: KDate, S: s, End: end}
		}
	}
	return Null
}

// FromJSONAs reads a stored calc value of a field whose result type is known: a date result reads back as a date (a
// list of dates as a list of dates), so `dateStart({Formula date})` works.
func FromJSONAs(raw json.RawMessage, resultType string) Value {
	v := FromJSON(raw)
	if resultType == "date" {
		return asDate(v)
	}
	return v
}

func asDate(v Value) Value {
	switch v.K {
	case KStr:
		if _, _, ok := parseDate(v.S); ok {
			return Date(v.S)
		}
	case KList:
		out := make([]Value, len(v.L))
		for i, item := range v.L {
			out[i] = asDate(item)
		}
		return List(out)
	}
	return v
}

// trimText removes white space and the byte order mark at both ends (what trim() and number reading drop).
func trimText(s string) string { return strings.TrimFunc(s, isSpace) }

// ValueKey is a hashable key of a value for unique() and the countUnique rollup: equal values share a key, and every
// empty value's key is "".
func ValueKey(v Value) string { return valueKey(v) }

func valueKey(v Value) string {
	switch v.K {
	case KNull:
		return ""
	case KNum:
		if v.N == 0 {
			return "n0" // -0 equals 0
		}
		return "n" + strconv.FormatFloat(v.N, 'g', -1, 64)
	case KStr:
		if v.S == "" {
			return ""
		}
		return "s" + v.S
	case KDate:
		if v.End == "" {
			return "s" + v.S // a date equals the text with its characters
		}
		return "d" + v.S + "/" + v.End
	case KBool:
		if v.B {
			return "b1"
		}
		return "b0"
	case KRow:
		return "s" + v.S
	case KList:
		if len(v.L) == 0 {
			return ""
		}
		var b strings.Builder
		b.WriteString("[")
		for _, item := range v.L {
			k := valueKey(item)
			b.WriteString(strconv.Itoa(len(k)))
			b.WriteString(":")
			b.WriteString(k)
		}
		return b.String()
	}
	return "e" + v.Err
}

// DateTime reads a value as a moment: a date, or a text in ISO form. ok is false for anything else.
func DateTime(v Value) (time.Time, bool) {
	if v.K != KDate && v.K != KStr {
		return time.Time{}, false
	}
	t, _, ok := parseDate(v.S)
	return t, ok
}
