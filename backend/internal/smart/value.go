// @file value.go
// @description Parsing of rule values: each operator names a value kind (shared/smart-fields.json) and this file reads and checks it.
// Used by: validate.go, sentence.go and the engine.
package smart

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Value is a rule value after parsing. Only the members of the operator's value kind are set.
type Value struct {
	Strings []string // kinds, tags, people, bases (item ids)
	Text    string   // text, words
	Number  int      // duration
	Unit    string   // duration: days, weeks or months
	Date    string   // date: YYYY-MM-DD
	From    string   // daterange
	To      string   // daterange
	Bytes   int64    // bytes
	Min     int64    // bytesrange
	Max     int64    // bytesrange
	Bool    bool     // bool
	Folder  string   // place
	Subtree bool     // place

	Lat, Lon float64 // geo: a point
	RadiusKm float64 // geo
	Label    string  // geo: the name the person picked ("Lisbon, Portugal"), for the sentence only
}

// MaxRadiusKm bounds a place rule's radius.
const MaxRadiusKm = 2000

// RootFolder in a place stands for the workspace root, which is not a folder item.
const RootFolder = "root"

// MeToken in a people list means the requesting user.
const MeToken = "me"

// KindValues are the glyph kinds the `kind` field accepts: the families the listing filters know, plus folder-like types.
var KindValues = []string{"pdf", "image", "video", "audio", "document", "slides", "text", "sheet", "archive", "code", "shortcut", "other", "folder", "page", "tasks", "whiteboard", "smart"}

var datePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// ParseValue reads the raw value of an operator with the given value kind.
func ParseValue(kind string, raw json.RawMessage) (Value, error) {
	var v Value
	trimmed := bytes.TrimSpace(raw)
	empty := len(trimmed) == 0 || string(trimmed) == "null"
	if kind == "none" {
		if !empty {
			return v, fmt.Errorf("this operator takes no value")
		}
		return v, nil
	}
	if empty {
		return v, fmt.Errorf("a value is required")
	}
	switch kind {
	case "kinds", "tags", "people", "bases":
		if err := json.Unmarshal(trimmed, &v.Strings); err != nil {
			return v, fmt.Errorf("the value must be a list of strings")
		}
		if len(v.Strings) == 0 {
			return v, fmt.Errorf("the list needs at least one value")
		}
		if len(v.Strings) > MaxListValues {
			return v, fmt.Errorf("lists have at most %d values", MaxListValues)
		}
		for _, s := range v.Strings {
			if err := checkText(s, kind == "people"); err != nil {
				return v, err
			}
			if kind == "kinds" && !slices.Contains(KindValues, s) {
				return v, fmt.Errorf("unknown kind %q", s)
			}
		}
	case "text", "words":
		if err := json.Unmarshal(trimmed, &v.Text); err != nil {
			return v, fmt.Errorf("the value must be a string")
		}
		if strings.TrimSpace(v.Text) == "" {
			return v, fmt.Errorf("the text must not be empty")
		}
		if err := checkText(v.Text, true); err != nil {
			return v, err
		}
	case "duration":
		var d struct {
			N    int    `json:"n"`
			Unit string `json:"unit"`
		}
		if err := strictDecode(trimmed, &d); err != nil {
			return v, fmt.Errorf("a duration is {n, unit}")
		}
		if d.N < 1 || d.N > MaxDurationNum || !slices.Contains(DurationUnits, d.Unit) {
			return v, fmt.Errorf("a duration is 1 to %d days, weeks or months", MaxDurationNum)
		}
		v.Number, v.Unit = d.N, d.Unit
	case "date":
		var d struct {
			Date string `json:"date"`
		}
		if err := strictDecode(trimmed, &d); err != nil || !validDate(d.Date) {
			return v, fmt.Errorf("a date is {date: \"YYYY-MM-DD\"}")
		}
		v.Date = d.Date
	case "daterange":
		var d struct {
			From string `json:"from"`
			To   string `json:"to"`
		}
		if err := strictDecode(trimmed, &d); err != nil || !validDate(d.From) || !validDate(d.To) || d.From > d.To {
			return v, fmt.Errorf("a date range is {from, to} in order, as YYYY-MM-DD")
		}
		v.From, v.To = d.From, d.To
	case "bytes":
		var n int64
		if err := json.Unmarshal(trimmed, &n); err != nil || n < 0 {
			return v, fmt.Errorf("a size is a number of bytes")
		}
		v.Bytes = n
	case "bytesrange":
		var r struct {
			Min int64 `json:"min"`
			Max int64 `json:"max"`
		}
		if err := strictDecode(trimmed, &r); err != nil || r.Min < 0 || r.Max < r.Min {
			return v, fmt.Errorf("a size range is {min, max} in bytes, in order")
		}
		v.Min, v.Max = r.Min, r.Max
	case "bool":
		if err := json.Unmarshal(trimmed, &v.Bool); err != nil {
			return v, fmt.Errorf("the value must be true or false")
		}
	case "place":
		var p struct {
			Folder  string `json:"folder"`
			Subtree bool   `json:"subtree"`
		}
		if err := strictDecode(trimmed, &p); err != nil || p.Folder == "" {
			return v, fmt.Errorf("a place is {folder, subtree}")
		}
		if err := checkText(p.Folder, false); err != nil {
			return v, err
		}
		v.Folder, v.Subtree = p.Folder, p.Subtree
	case "geo":
		var g struct {
			Lat      float64 `json:"lat"`
			Lon      float64 `json:"lon"`
			RadiusKm float64 `json:"radiusKm"`
			Label    string  `json:"label"`
		}
		if err := strictDecode(trimmed, &g); err != nil || g.Lat < -90 || g.Lat > 90 || g.Lon < -180 || g.Lon > 180 || (g.Lat == 0 && g.Lon == 0) {
			return v, fmt.Errorf("a place is {lat, lon, radiusKm, label?} with a real position")
		}
		if g.RadiusKm < 1 || g.RadiusKm > MaxRadiusKm {
			return v, fmt.Errorf("the radius is 1 to %d km", MaxRadiusKm)
		}
		if utf8.RuneCountInString(g.Label) > MaxTextRunes {
			return v, fmt.Errorf("values are at most %d characters", MaxTextRunes)
		}
		v.Lat, v.Lon, v.RadiusKm, v.Label = g.Lat, g.Lon, g.RadiusKm, g.Label
	default:
		return v, fmt.Errorf("unknown value kind %q", kind)
	}
	return v, nil
}

func checkText(s string, allowSpaces bool) error {
	if s == "" {
		return fmt.Errorf("values must not be empty")
	}
	if utf8.RuneCountInString(s) > MaxTextRunes {
		return fmt.Errorf("values are at most %d characters", MaxTextRunes)
	}
	if !allowSpaces && strings.ContainsAny(s, " \t\n") {
		return fmt.Errorf("invalid value %q", s)
	}
	return nil
}

func validDate(s string) bool {
	if !datePattern.MatchString(s) {
		return false
	}
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}
