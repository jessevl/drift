// @file dates.go
// @description Resolves a date operator and its parameters to a half-open interval of local days, in the requester's time zone, and converts it to the two forms the data uses: local date strings (task due dates) and UTC database times (item dates).
// Used by: fields.go.
package engine

import (
	"time"

	"drift/internal/smart"
)

// dbTimeLayout is how PocketBase stores times.
const dbTimeLayout = "2006-01-02 15:04:05.000Z"

const dayLayout = "2006-01-02"

// interval is [From, To) in local midnights; a zero time is open-ended.
type interval struct {
	From, To time.Time
}

func (c Context) today() time.Time {
	n := c.Now.In(c.Loc)
	return time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, c.Loc)
}

func (c Context) parseDay(s string) time.Time {
	t, err := time.ParseInLocation(dayLayout, s, c.Loc)
	if err != nil {
		return time.Time{}
	}
	return t
}

func addUnits(t time.Time, n int, unit string) time.Time {
	switch unit {
	case "weeks":
		return t.AddDate(0, 0, 7*n)
	case "months":
		return t.AddDate(0, n, 0)
	}
	return t.AddDate(0, 0, n)
}

func (c Context) weekStart() time.Time {
	t := c.today()
	back := int(t.Weekday()) - 1 // Monday
	if c.WeekStartsSunday {
		back = int(t.Weekday())
	}
	if back < 0 {
		back += 7
	}
	return t.AddDate(0, 0, -back)
}

// resolve turns a date operator into an interval of local days. ok is false for operators that are not date ranges.
func (c Context) resolve(op string, v smart.Value) (interval, bool) {
	today := c.today()
	switch op {
	case "is_today":
		return interval{today, today.AddDate(0, 0, 1)}, true
	case "is_this_week":
		start := c.weekStart()
		return interval{start, start.AddDate(0, 0, 7)}, true
	case "is_this_month":
		first := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, c.Loc)
		return interval{first, first.AddDate(0, 1, 0)}, true
	case "in_next", "within":
		if op == "within" {
			return interval{addUnits(today, -v.Number, v.Unit), today.AddDate(0, 0, 1)}, true
		}
		return interval{today, addUnits(today, v.Number, v.Unit).AddDate(0, 0, 1)}, true
	case "in_last":
		return interval{addUnits(today, -v.Number, v.Unit), today.AddDate(0, 0, 1)}, true
	case "older_than":
		return interval{To: addUnits(today, -v.Number, v.Unit)}, true
	case "before":
		return interval{To: c.parseDay(v.Date)}, true
	case "after":
		return interval{From: c.parseDay(v.Date).AddDate(0, 0, 1)}, true
	case "on":
		d := c.parseDay(v.Date)
		return interval{d, d.AddDate(0, 0, 1)}, true
	case "between":
		return interval{c.parseDay(v.From), c.parseDay(v.To).AddDate(0, 0, 1)}, true
	}
	return interval{}, false
}

// days returns the interval as local date strings; "" is open.
func (i interval) days() (from, to string) {
	if !i.From.IsZero() {
		from = i.From.Format(dayLayout)
	}
	if !i.To.IsZero() {
		to = i.To.Format(dayLayout)
	}
	return
}

// wall returns the interval as wall-clock database times (the local midnights written without a zone conversion), the
// scale of `items.takenLocal`; "" is open.
func (i interval) wall() (from, to string) {
	label := func(t time.Time) string {
		y, m, d := t.Date()
		return time.Date(y, m, d, t.Hour(), t.Minute(), t.Second(), t.Nanosecond(), time.UTC).Format(dbTimeLayout)
	}
	if !i.From.IsZero() {
		from = label(i.From)
	}
	if !i.To.IsZero() {
		to = label(i.To)
	}
	return
}

// instants returns the interval as UTC database times; "" is open.
func (i interval) instants() (from, to string) {
	if !i.From.IsZero() {
		from = i.From.UTC().Format(dbTimeLayout)
	}
	if !i.To.IsZero() {
		to = i.To.UTC().Format(dbTimeLayout)
	}
	return
}
