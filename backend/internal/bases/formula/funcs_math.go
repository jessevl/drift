// @file funcs_math.go
// @description The math functions of the formula language: rounding (half away from zero, up, down, truncated), powers and logarithms, and the aggregates sum, avg, min and max (over numbers and lists, with an optional lambda over a list; min and max also take dates), plus sumIf and countIf.
// Used by: the function registry (funcs.go).
package formula

import (
	"math"
	"time"
)

func mathFunctions() map[string]fn {
	return map[string]fn{
		"abs": num1(func(f float64) Value { return Num(math.Abs(f)) }),
		"sign": num1(func(f float64) Value {
			switch {
			case f > 0:
				return Num(1)
			case f < 0:
				return Num(-1)
			}
			return Num(0)
		}),
		"floor": num1(func(f float64) Value { return Num(math.Floor(f)) }),
		"ceil":  num1(func(f float64) Value { return Num(math.Ceil(f)) }),
		"sqrt": num1(func(f float64) Value {
			if f < 0 {
				return Errf("#NUM: the square root of a negative number")
			}
			return Num(math.Sqrt(f))
		}),
		"exp":   num1(func(f float64) Value { return numResult(math.Exp(f)) }),
		"round": roundFn("round", func(x float64) float64 { return math.Floor(x + 0.5) }),
		"roundup": roundFn("roundUp", func(x float64) float64 {
			return math.Ceil(snap(x))
		}),
		"rounddown": roundFn("roundDown", func(x float64) float64 { return math.Floor(snap(x)) }),
		"trunc":     roundFn("trunc", func(x float64) float64 { return math.Floor(snap(x)) }),
		"pow": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: pow needs two numbers")
			}
			x, e := a[0].ToNum()
			y, e2 := a[1].ToNum()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			return numResult(math.Pow(x, y))
		}),
		"mod": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: mod needs two numbers")
			}
			x, e := a[0].ToNum()
			y, e2 := a[1].ToNum()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			if y == 0 {
				return Errf("#DIV/0")
			}
			return Num(math.Mod(x, y))
		}),
		"log": eager(func(a []Value) Value {
			if len(a) < 1 || len(a) > 2 {
				return Errf("#ERROR: log needs a number and an optional base")
			}
			x, e := a[0].ToNum()
			base, e2 := optNum(a, 1, 10)
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			if x <= 0 || base <= 0 || base == 1 {
				return Errf("#NUM: log is not defined here")
			}
			return numResult(math.Log(x) / math.Log(base))
		}),
		"sum": aggregate(func(ns []float64) Value { return Num(total(ns)) }),
		"avg": aggregate(func(ns []float64) Value {
			if len(ns) == 0 {
				return Null
			}
			return Num(total(ns) / float64(len(ns)))
		}),
		"min":     extreme(-1),
		"max":     extreme(1),
		"sumif":   conditional(true),
		"countif": conditional(false),
	}
}

func total(ns []float64) float64 {
	t := 0.0
	for _, n := range ns {
		t += n
	}
	return t
}

// snap removes the floating point noise of a scaled number (1.21 * 10 is 12.100000000000001), so rounding up or down
// does not move a number that is already whole at the requested digits.
func snap(x float64) float64 {
	if r := math.Round(x); math.Abs(x-r) < 1e-9*math.Max(1, math.Abs(x)) {
		return r
	}
	return x
}

// roundFn rounds the magnitude with f at the given digits (0 by default; negative rounds to tens, hundreds...) and
// puts the sign back, so rounding is symmetric around zero.
func roundFn(name string, f func(x float64) float64) fn {
	return eager(func(a []Value) Value {
		if len(a) < 1 || len(a) > 2 {
			return Errf("#ERROR: " + name + " needs a number and optional digits")
		}
		x, e := a[0].ToNum()
		digits, e2 := optNum(a, 1, 0)
		if err := firstErr(e, e2); err.IsErr() {
			return err
		}
		p := math.Pow(10, math.Trunc(digits))
		return numResult(math.Copysign(f(math.Abs(x)*p)/p, x))
	})
}

// collect flattens the arguments of an aggregate into values: a list adds its items, and sum(list, x => value) adds
// what the lambda returns for each item. Empty values are skipped.
func collect(env *Env, args []Node) ([]Value, Value) {
	var out []Value
	add := func(v Value) { out = flatten(out, v) }
	if len(args) == 2 {
		if l, ok := args[1].(lambdaNode); ok {
			if len(l.params) != 1 {
				return nil, Errf("#ERROR: the lambda of an aggregate takes one parameter")
			}
			items, e := itemsOf(env, args[0])
			if e.IsErr() {
				return nil, e
			}
			for _, item := range items {
				r := call(env, l, item)
				if r.IsErr() {
					return nil, r
				}
				add(r)
			}
			return out, Null
		}
	}
	for _, a := range args {
		v := eval(a, env)
		if v.IsErr() {
			return nil, v
		}
		add(v)
	}
	return out, Null
}

// flatten appends a value to out: the items of a list (recursively), nothing for an empty value.
func flatten(out []Value, v Value) []Value {
	if v.K == KList {
		for _, item := range v.L {
			out = flatten(out, item)
		}
		return out
	}
	if !v.IsEmpty() {
		out = append(out, v)
	}
	return out
}

// numbers converts collected values for arithmetic: a numeric text is its number, true is 1, other text is an error.
func numbers(vals []Value) ([]float64, Value) {
	ns := make([]float64, 0, len(vals))
	for _, v := range vals {
		n, e := v.ToNum()
		if e.IsErr() {
			return nil, e
		}
		ns = append(ns, n)
	}
	return ns, Null
}

// aggregate applies f to the numbers of the arguments (see collect).
func aggregate(f func(ns []float64) Value) fn {
	return func(env *Env, args []Node) Value {
		vals, e := collect(env, args)
		if e.IsErr() {
			return e
		}
		ns, e := numbers(vals)
		if e.IsErr() {
			return e
		}
		return f(ns)
	}
}

// extreme is min (dir -1) and max (dir 1): over numbers, or over dates when every value is a date.
func extreme(dir int) fn {
	return func(env *Env, args []Node) Value {
		vals, e := collect(env, args)
		if e.IsErr() {
			return e
		}
		if len(vals) == 0 {
			return Null
		}
		dates := 0
		for _, v := range vals {
			if v.K == KDate {
				dates++
			}
		}
		if dates > 0 {
			if dates < len(vals) {
				return Errf("#VALUE: min and max compare dates with dates and numbers with numbers")
			}
			var best Value
			var bestT time.Time
			for i, v := range vals {
				t, _, e := dateOf(v)
				if e.IsErr() {
					return e
				}
				if i == 0 || (dir < 0 && t.Before(bestT)) || (dir > 0 && t.After(bestT)) {
					best, bestT = Date(v.S), t
				}
			}
			return best
		}
		ns, e := numbers(vals)
		if e.IsErr() {
			return e
		}
		m := ns[0]
		for _, n := range ns {
			if dir < 0 {
				m = math.Min(m, n)
			} else {
				m = math.Max(m, n)
			}
		}
		return Num(m)
	}
}

// conditional is sumIf (the items, or what the value lambda returns, where the condition holds) and countIf.
func conditional(summing bool) fn {
	return func(env *Env, args []Node) Value {
		name := "countIf"
		if summing {
			name = "sumIf"
		}
		if len(args) < 2 || len(args) > 3 || (!summing && len(args) == 3) {
			return Errf("#ERROR: " + name + " needs a list and a condition such as x => x > 1")
		}
		cond, e := lambdaOf(args[1], 1, name)
		if e.IsErr() {
			return e
		}
		var value *lambdaNode
		if len(args) == 3 {
			l, e := lambdaOf(args[2], 1, name)
			if e.IsErr() {
				return e
			}
			value = &l
		}
		items, e := itemsOf(env, args[0])
		if e.IsErr() {
			return e
		}
		t, count := 0.0, 0
		for _, item := range items {
			c := call(env, cond, item)
			if c.IsErr() {
				return c
			}
			if !c.Truthy() {
				continue
			}
			count++
			if !summing {
				continue
			}
			v := item
			if value != nil {
				v = call(env, *value, item)
			}
			if v.IsErr() {
				return v
			}
			ns, e := numbers(flatten(nil, v))
			if e.IsErr() {
				return e
			}
			t += total(ns)
		}
		if summing {
			return Num(t)
		}
		return Num(float64(count))
	}
}
