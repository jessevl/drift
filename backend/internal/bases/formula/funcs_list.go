// @file funcs_list.go
// @description The list functions of the formula language: map, filter, reduce, some and every with lambdas, first, last, at, indexOf and slice by position (0-based), sort and sortBy (ascending or "desc", stable), unique (by value, in one pass) and flat.
// Used by: the function registry (funcs.go).
package formula

import (
	"math"
	"sort"
	"strings"
	"unicode/utf8"
)

func listFunctions() map[string]fn {
	return map[string]fn{
		"map":    listLambda("map"),
		"filter": listLambda("filter"),
		"some":   listLambda("some"),
		"every":  listLambda("every"),
		"reduce": func(env *Env, args []Node) Value {
			if len(args) != 3 {
				return Errf("#ERROR: reduce needs a list, a lambda such as (total, x) => total + x and a start value")
			}
			l, e := lambdaOf(args[1], 2, "reduce")
			if e.IsErr() {
				return e
			}
			items, e := itemsOf(env, args[0])
			if e.IsErr() {
				return e
			}
			acc := eval(args[2], env)
			if acc.IsErr() {
				return acc
			}
			for _, item := range items {
				acc = call(env, l, acc, item)
				if acc.IsErr() {
					return acc
				}
			}
			return acc
		},
		"first": one(func(v Value) Value {
			if v.K == KList && len(v.L) > 0 {
				return v.L[0]
			}
			return Null
		}),
		"last": one(func(v Value) Value {
			if v.K == KList && len(v.L) > 0 {
				return v.L[len(v.L)-1]
			}
			return Null
		}),
		"at": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: at needs a list and a position")
			}
			i, e := a[1].ToNum()
			if e.IsErr() {
				return e
			}
			if a[0].K != KList || i < 0 || clampInt(i) >= len(a[0].L) {
				return Null
			}
			return a[0].L[clampInt(i)]
		}),
		"indexof": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: indexOf needs a list (or text) and a value")
			}
			if a[0].K == KList {
				for i, item := range a[0].L {
					if Equal(item, a[1]) {
						return Num(float64(i))
					}
				}
				return Num(-1)
			}
			s, e := a[0].ToStr()
			sub, e2 := a[1].ToStr()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			idx := strings.Index(s, sub)
			if idx < 0 {
				return Num(-1)
			}
			return Num(float64(utf8.RuneCountInString(s[:idx])))
		}),
		"slice": eager(func(a []Value) Value {
			if len(a) < 2 || len(a) > 3 {
				return Errf("#ERROR: slice needs a list (or text), a start and an optional end")
			}
			start, e := a[1].ToNum()
			end, e2 := optNum(a, 2, math.Inf(1))
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			if a[0].K == KList {
				from, to := sliceBounds(len(a[0].L), start, end)
				return List(append([]Value(nil), a[0].L[from:to]...))
			}
			s, e3 := a[0].ToStr()
			if e3.IsErr() {
				return e3
			}
			r := []rune(s)
			from, to := sliceBounds(len(r), start, end)
			return Str(string(r[from:to]))
		}),
		"sort": eager(func(a []Value) Value {
			if len(a) < 1 || len(a) > 2 {
				return Errf("#ERROR: sort needs a list and an optional direction")
			}
			desc, e := direction(a, 1)
			if e.IsErr() {
				return e
			}
			if a[0].K != KList {
				return a[0]
			}
			return sortValues(a[0].L, a[0].L, desc)
		}),
		"sortby": func(env *Env, args []Node) Value {
			if len(args) < 2 || len(args) > 3 {
				return Errf("#ERROR: sortBy needs a list, a lambda such as x => x.Name and an optional direction")
			}
			l, e := lambdaOf(args[1], 1, "sortBy")
			if e.IsErr() {
				return e
			}
			items, e := itemsOf(env, args[0])
			if e.IsErr() {
				return e
			}
			var dirs []Value
			if len(args) == 3 {
				d := eval(args[2], env)
				if d.IsErr() {
					return d
				}
				dirs = []Value{Null, d}
			}
			desc, e := direction(dirs, 1)
			if e.IsErr() {
				return e
			}
			keys := make([]Value, len(items))
			for i, item := range items {
				keys[i] = call(env, l, item)
				if keys[i].IsErr() {
					return keys[i]
				}
			}
			return sortValues(items, keys, desc)
		},
		"unique": one(func(v Value) Value {
			if v.K != KList {
				return v
			}
			seen := make(map[string]bool, len(v.L))
			var out []Value
			for _, item := range v.L {
				k := valueKey(item)
				if !seen[k] {
					seen[k] = true
					out = append(out, item)
				}
			}
			return List(out)
		}),
		"flat": one(func(v Value) Value {
			if v.K != KList {
				return v
			}
			var out []Value
			for _, item := range v.L {
				if item.K == KList {
					out = append(out, item.L...)
				} else {
					out = append(out, item)
				}
			}
			return List(out)
		}),
	}
}

// listLambda is map (the lambda's results), filter (the items it holds for), some and every.
func listLambda(name string) fn {
	return func(env *Env, args []Node) Value {
		if len(args) != 2 {
			return Errf("#ERROR: " + name + " needs a list and a lambda such as x => x * 2")
		}
		l, e := lambdaOf(args[1], 1, name)
		if e.IsErr() {
			return e
		}
		items, e := itemsOf(env, args[0])
		if e.IsErr() {
			return e
		}
		var out []Value
		for _, item := range items {
			r := call(env, l, item)
			if r.IsErr() {
				return r
			}
			switch name {
			case "map":
				out = append(out, r)
			case "filter":
				if r.Truthy() {
					out = append(out, item)
				}
			case "some":
				if r.Truthy() {
					return Bool(true)
				}
			case "every":
				if !r.Truthy() {
					return Bool(false)
				}
			}
		}
		switch name {
		case "some":
			return Bool(false)
		case "every":
			return Bool(true)
		}
		return List(out)
	}
}

// direction reads an optional "asc" or "desc" at i.
func direction(a []Value, i int) (bool, Value) {
	if i >= len(a) || a[i].IsEmpty() {
		return false, Null
	}
	s, e := a[i].ToStr()
	if e.IsErr() {
		return false, e
	}
	switch strings.ToLower(trimText(s)) {
	case "asc", "ascending":
		return false, Null
	case "desc", "descending":
		return true, Null
	}
	return false, Errf("#VALUE: the direction is \"asc\" or \"desc\"")
}

// sortValues orders items by their keys (stable; equal keys keep their order in both directions).
func sortValues(items, keys []Value, desc bool) Value {
	idx := make([]int, len(items))
	for i := range idx {
		idx[i] = i
	}
	var bad Value
	sort.SliceStable(idx, func(i, j int) bool {
		a, b := keys[idx[i]], keys[idx[j]]
		if desc {
			a, b = b, a
		}
		c, e := Compare(a, b)
		if e.IsErr() {
			bad = e
		}
		return c < 0
	})
	if bad.IsErr() {
		return bad
	}
	out := make([]Value, len(items))
	for i, k := range idx {
		out[i] = items[k]
	}
	return List(out)
}

// sliceBounds turns start and end (negative counts from the end, as in JavaScript) into bounds within n.
func sliceBounds(n int, start, end float64) (int, int) {
	clamp := func(x float64) int {
		if math.IsInf(x, 1) {
			return n
		}
		i := clampInt(math.Trunc(x))
		if i < 0 {
			i += n
		}
		return max(0, min(n, i))
	}
	from, to := clamp(start), clamp(end)
	if to < from {
		to = from
	}
	return from, to
}
