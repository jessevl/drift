// @file funcs_date.go
// @description The date functions of the formula language: now and today (in the base's time zone), building and reading dates, moving them by units (month ends stay in their month), differences, month ends, working days, formatting and date ranges.
// Used by: the function registry (funcs.go).
package formula

import (
	"math"
	"time"
)

// maxWorkdaySpan bounds the days workday and networkdays walk (about 270 years).
const maxWorkdaySpan = 100_000

func dateFunctions() map[string]fn {
	return map[string]fn{
		"now": func(env *Env, args []Node) Value {
			return Date(formatDate(env.Now.UTC(), true))
		},
		"today": func(env *Env, args []Node) Value {
			loc := env.Loc
			if loc == nil {
				loc = time.UTC
			}
			local := env.Now.In(loc)
			return Date(formatDate(time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, time.UTC), false))
		},
		"date": eager(func(a []Value) Value {
			if len(a) != 3 {
				return Errf("#ERROR: date needs a year, month and day")
			}
			y, e := a[0].ToNum()
			m, e2 := a[1].ToNum()
			d, e3 := a[2].ToNum()
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			if math.Abs(y) > 9999 || math.Abs(m) > 120_000 || math.Abs(d) > 3_660_000 {
				return Errf("#NUM: the date is out of range")
			}
			t := time.Date(int(y), time.Month(int(m)), int(d), 0, 0, 0, 0, time.UTC)
			if t.Year() < 0 || t.Year() > 9999 {
				return Errf("#NUM: the date is out of range")
			}
			return Date(formatDate(t, false))
		}),
		"year":    dateNum(func(t time.Time) float64 { return float64(t.Year()) }),
		"month":   dateNum(func(t time.Time) float64 { return float64(int(t.Month())) }),
		"day":     dateNum(func(t time.Time) float64 { return float64(t.Day()) }),
		"hour":    dateNum(func(t time.Time) float64 { return float64(t.Hour()) }),
		"minute":  dateNum(func(t time.Time) float64 { return float64(t.Minute()) }),
		"weekday": dateNum(func(t time.Time) float64 { return float64(isoWeekday(t)) }),
		"week":    dateNum(func(t time.Time) float64 { return float64(isoWeek(t)) }),
		"dateadd": eager(func(a []Value) Value { return dateShift(a, 1) }),
		"datesub": eager(func(a []Value) Value { return dateShift(a, -1) }),
		"datediff": eager(func(a []Value) Value {
			if len(a) != 3 {
				return Errf("#ERROR: dateDiff needs two dates and a unit")
			}
			x, _, e := dateOf(a[0])
			y, _, e2 := dateOf(a[1])
			u, e3 := a[2].ToStr()
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			n, ok := diffUnits(x, y, unitOf(u))
			if !ok {
				return Errf("#VALUE: unknown unit " + u)
			}
			return Num(float64(n))
		}),
		"edate": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: edate needs a date and a number of months")
			}
			return dateShift([]Value{a[0], a[1], Str("month")}, 1)
		}),
		"eomonth": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: eomonth needs a date and a number of months")
			}
			t, _, e := dateOf(a[0])
			n, e2 := a[1].ToNum()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			first := time.Date(t.Year(), t.Month()+time.Month(clampInt(math.Trunc(n))), 1, 0, 0, 0, 0, time.UTC)
			return Date(formatDate(first.AddDate(0, 1, -1), false))
		}),
		"workday": eager(func(a []Value) Value {
			if len(a) < 2 || len(a) > 3 {
				return Errf("#ERROR: workday needs a date, a number of days and optional holidays")
			}
			t, _, e := dateOf(a[0])
			n, e2 := a[1].ToNum()
			holidays, e3 := holidaySet(a, 2)
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			days := clampInt(math.Trunc(n))
			if days > maxWorkdaySpan || days < -maxWorkdaySpan {
				return Errf("#NUM: too many days")
			}
			step := 1
			if days < 0 {
				step, days = -1, -days
			}
			day := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
			for days > 0 {
				day = day.AddDate(0, 0, step)
				if isWorkday(day, holidays) {
					days--
				}
			}
			return Date(formatDate(day, false))
		}),
		"networkdays": eager(func(a []Value) Value {
			if len(a) < 2 || len(a) > 3 {
				return Errf("#ERROR: networkdays needs two dates and optional holidays")
			}
			from, _, e := dateOf(a[0])
			to, _, e2 := dateOf(a[1])
			holidays, e3 := holidaySet(a, 2)
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			from = time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, time.UTC)
			to = time.Date(to.Year(), to.Month(), to.Day(), 0, 0, 0, 0, time.UTC)
			sign := 1.0
			if to.Before(from) {
				from, to, sign = to, from, -1
			}
			if to.Sub(from) > maxWorkdaySpan*24*time.Hour {
				return Errf("#NUM: the dates are too far apart")
			}
			count := 0
			for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
				if isWorkday(d, holidays) {
					count++
				}
			}
			return Num(sign * float64(count))
		}),
		"dateformat": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: dateFormat needs a date and a format")
			}
			t, _, e := dateOf(a[0])
			layout, e2 := a[1].ToStr()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			return Str(formatWith(t, layout))
		}),
		"datestart": one(func(v Value) Value {
			if v.K == KDate {
				return Date(v.S)
			}
			return Null
		}),
		"dateend": one(func(v Value) Value {
			if v.K == KDate {
				if v.End != "" {
					return Date(v.End)
				}
				return Date(v.S)
			}
			return Null
		}),
		"todate": one(func(v Value) Value {
			t, hasTime, e := dateOf(v)
			if e.IsErr() {
				return e
			}
			return Date(formatDate(t, hasTime))
		}),
	}
}

// dateShift is dateAdd (sign 1) and dateSub (sign -1): a date, an amount and a unit.
func dateShift(a []Value, sign int) Value {
	if len(a) != 3 {
		return Errf("#ERROR: dateAdd needs a date, a number and a unit")
	}
	t, hasTime, e := dateOf(a[0])
	n, e2 := a[1].ToNum()
	u, e3 := a[2].ToStr()
	if err := firstErr(e, e2, e3); err.IsErr() {
		return err
	}
	unit := unitOf(u)
	out, ok := addUnits(t, sign*clampInt(math.Trunc(n)), unit)
	if !ok {
		return Errf("#VALUE: unknown unit " + u)
	}
	return Date(formatDate(out, hasTime || unit == "hour" || unit == "minute"))
}

// holidaySet reads the optional holidays argument at i: a date or a list of dates, by YYYY-MM-DD.
func holidaySet(a []Value, i int) (map[string]bool, Value) {
	out := map[string]bool{}
	if i >= len(a) {
		return out, Null
	}
	for _, v := range flatten(nil, a[i]) {
		t, _, e := dateOf(v)
		if e.IsErr() {
			return nil, e
		}
		out[t.Format("2006-01-02")] = true
	}
	return out, Null
}

func dateNum(f func(t time.Time) float64) fn {
	return one(func(v Value) Value {
		t, _, e := dateOf(v)
		if e.IsErr() {
			return e
		}
		return Num(f(t))
	})
}
