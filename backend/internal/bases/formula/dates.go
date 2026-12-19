// @file dates.go
// @description Date arithmetic for formulas: reading an ISO date or date-time (a zone offset is turned into UTC), adding and subtracting units (a month end stays in its month), the difference between two dates, ISO week numbers, working days, and formatting with `YYYY MM DD HH mm ss` tokens. Everything is in UTC, so a day never moves with a time zone; only today() reads the base's zone.
// Used by: the date functions.
//
// A date is `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM[:SS]`. A result keeps the date-only shape unless the input had a time or the unit is hours or minutes.
package formula

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var monthNames = []string{"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"}
var dayNames = []string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}

// datePattern is the ISO shape both engines read: a date, optionally a time (`T` or a space), seconds, a fraction and
// `Z` or an offset such as `+02:00`.
var datePattern = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$`)

// parseDate reads an ISO date or date-time into UTC. hasTime reports whether the text carried a time of day.
func parseDate(s string) (t time.Time, hasTime bool, ok bool) {
	m := datePattern.FindStringSubmatch(trimText(s))
	if m == nil {
		return time.Time{}, false, false
	}
	num := func(x string) int {
		n, _ := strconv.Atoi(x)
		return n
	}
	y, mo, d, h, mi, sec := num(m[1]), num(m[2]), num(m[3]), num(m[4]), num(m[5]), num(m[6])
	t = time.Date(y, time.Month(mo), d, h, mi, sec, 0, time.UTC)
	if t.Year() != y || int(t.Month()) != mo || t.Day() != d || h > 23 || mi > 59 || sec > 59 {
		return time.Time{}, false, false
	}
	if off := m[7]; off != "" && off != "Z" {
		digits := strings.ReplaceAll(off[1:], ":", "")
		oh, om := num(digits[:2]), num(digits[2:])
		if oh > 23 || om > 59 {
			return time.Time{}, false, false
		}
		shift := time.Duration(oh)*time.Hour + time.Duration(om)*time.Minute
		if off[0] == '+' {
			shift = -shift
		}
		t = t.Add(shift)
	}
	return t, m[4] != "", true
}

func formatDate(t time.Time, withTime bool) string {
	if withTime {
		return t.Format("2006-01-02T15:04")
	}
	return t.Format("2006-01-02")
}

// dateOf reads a value as a date: a date value, or a text that parses as one.
func dateOf(v Value) (time.Time, bool, Value) {
	if v.K == KErr {
		return time.Time{}, false, v
	}
	if v.K == KDate || v.K == KStr {
		if t, hasTime, ok := parseDate(v.S); ok {
			return t, hasTime, Null
		}
	}
	return time.Time{}, false, Errf("#VALUE: not a date")
}

// unitOf normalizes a unit name (singular or plural).
func unitOf(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	return strings.TrimSuffix(s, "s")
}

func addUnits(t time.Time, n int, unit string) (time.Time, bool) {
	switch unit {
	case "day":
		return t.AddDate(0, 0, n), true
	case "week":
		return t.AddDate(0, 0, 7*n), true
	case "month":
		return addMonths(t, n), true
	case "quarter":
		return addMonths(t, 3*n), true
	case "year":
		return addMonths(t, 12*n), true
	case "hour":
		return t.Add(time.Duration(n) * time.Hour), true
	case "minute":
		return t.Add(time.Duration(n) * time.Minute), true
	}
	return t, false
}

// addMonths moves a date by whole months, keeping the day inside the target month (January 31 plus a month is
// February 28 or 29).
func addMonths(t time.Time, n int) time.Time {
	first := time.Date(t.Year(), t.Month()+time.Month(n), 1, t.Hour(), t.Minute(), t.Second(), 0, time.UTC)
	return first.AddDate(0, 0, min(t.Day(), daysIn(first))-1)
}

// daysIn is the number of days of the month of t.
func daysIn(t time.Time) int {
	return time.Date(t.Year(), t.Month()+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

// isWorkday reports whether a day is Monday to Friday and not a holiday (holidays by YYYY-MM-DD).
func isWorkday(t time.Time, holidays map[string]bool) bool {
	wd := t.Weekday()
	return wd != time.Saturday && wd != time.Sunday && !holidays[t.Format("2006-01-02")]
}

// diffUnits is a - b in whole units, truncated toward zero.
func diffUnits(a, b time.Time, unit string) (int, bool) {
	switch unit {
	case "minute":
		return int(a.Sub(b) / time.Minute), true
	case "hour":
		return int(a.Sub(b) / time.Hour), true
	case "day":
		return int(a.Sub(b) / (24 * time.Hour)), true
	case "week":
		return int(a.Sub(b) / (7 * 24 * time.Hour)), true
	case "month", "quarter", "year":
		months := (a.Year()-b.Year())*12 + int(a.Month()) - int(b.Month())
		shifted, _ := addUnits(b, months, "month")
		if months > 0 && a.Before(shifted) {
			months--
		} else if months < 0 && a.After(shifted) {
			months++
		}
		switch unit {
		case "quarter":
			return months / 3, true
		case "year":
			return months / 12, true
		}
		return months, true
	}
	return 0, false
}

func isoWeek(t time.Time) int {
	_, w := t.ISOWeek()
	return w
}

func isoWeekday(t time.Time) int {
	d := int(t.Weekday())
	if d == 0 {
		return 7
	}
	return d
}

// formatWith writes a date with tokens YYYY YY MMMM MMM MM M DD D dddd ddd HH H mm ss; other characters stay.
func formatWith(t time.Time, layout string) string {
	var b strings.Builder
	rs := []rune(layout)
	for i := 0; i < len(rs); {
		rest := string(rs[i:])
		matched := false
		for _, tok := range []string{"YYYY", "MMMM", "dddd", "MMM", "ddd", "YY", "MM", "DD", "HH", "mm", "ss", "M", "D", "H"} {
			if strings.HasPrefix(rest, tok) {
				switch tok {
				case "YYYY":
					fmt.Fprintf(&b, "%04d", t.Year())
				case "YY":
					fmt.Fprintf(&b, "%02d", t.Year()%100)
				case "MMMM":
					b.WriteString(monthNames[t.Month()-1])
				case "MMM":
					b.WriteString(monthNames[t.Month()-1][:3])
				case "MM":
					fmt.Fprintf(&b, "%02d", int(t.Month()))
				case "M":
					fmt.Fprintf(&b, "%d", int(t.Month()))
				case "DD":
					fmt.Fprintf(&b, "%02d", t.Day())
				case "D":
					fmt.Fprintf(&b, "%d", t.Day())
				case "dddd":
					b.WriteString(dayNames[t.Weekday()])
				case "ddd":
					b.WriteString(dayNames[t.Weekday()][:3])
				case "HH":
					fmt.Fprintf(&b, "%02d", t.Hour())
				case "H":
					fmt.Fprintf(&b, "%d", t.Hour())
				case "mm":
					fmt.Fprintf(&b, "%02d", t.Minute())
				case "ss":
					fmt.Fprintf(&b, "%02d", t.Second())
				}
				i += len([]rune(tok))
				matched = true
				break
			}
		}
		if !matched {
			b.WriteRune(rs[i])
			i++
		}
	}
	return b.String()
}
