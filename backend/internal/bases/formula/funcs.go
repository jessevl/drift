// @file funcs.go
// @description The function registry of the formula language and the helpers the functions share: eager argument evaluation, argument count checks, number and text conversion, and lambda calls. The functions themselves live by family in funcs_text.go, funcs_math.go, funcs_logic.go, funcs_date.go and funcs_list.go; shared/formula-functions.json lists them all (a test keeps the two in step). Each function receives its unevaluated arguments so `if`, `and`, `iferror`, `let` and the list functions can be lazy.
// Used by: the evaluator.
//
// Positions in text functions are 1-based and count characters (runes); list positions (`at`, `slice`, `indexOf`) are
// 0-based. Mirrored by frontend/src/items/bases/formula/funcs.ts.
package formula

import (
	"math"
	"strings"
)

type fn func(env *Env, args []Node) Value

var functions = map[string]fn{}

// register adds a family of functions, under each name and alias of the manifest.
func register(fns map[string]fn) {
	for name, f := range fns {
		functions[name] = f
	}
}

func init() {
	register(textFunctions())
	register(mathFunctions())
	register(logicFunctions())
	register(dateFunctions())
	register(listFunctions())
	for _, s := range Manifest {
		f, ok := functions[strings.ToLower(s.Name)]
		if !ok {
			continue // the registry test reports it
		}
		for _, a := range s.Aliases {
			functions[strings.ToLower(a)] = f
		}
	}
}

func eager(f func(a []Value) Value) fn {
	return func(env *Env, args []Node) Value {
		vals := make([]Value, len(args))
		for i, a := range args {
			vals[i] = eval(a, env)
			if vals[i].IsErr() {
				return vals[i]
			}
		}
		return f(vals)
	}
}

func one(f func(v Value) Value) fn {
	return eager(func(a []Value) Value {
		if len(a) != 1 {
			return Errf("#ERROR: this function takes one argument")
		}
		return f(a[0])
	})
}

func text1(f func(s string) Value) fn {
	return one(func(v Value) Value {
		s, e := v.ToStr()
		if e.IsErr() {
			return e
		}
		return f(s)
	})
}

func num1(f func(x float64) Value) fn {
	return one(func(v Value) Value {
		x, e := v.ToNum()
		if e.IsErr() {
			return e
		}
		return f(x)
	})
}

func text2(a []Value, f func(s, sub string) bool) Value {
	if len(a) != 2 {
		return Errf("#ERROR: this function takes two arguments")
	}
	s, e := a[0].ToStr()
	sub, e2 := a[1].ToStr()
	if err := firstErr(e, e2); err.IsErr() {
		return err
	}
	return Bool(f(s, sub))
}

func firstErr(vs ...Value) Value {
	for _, v := range vs {
		if v.IsErr() {
			return v
		}
	}
	return Null
}

// optNum reads an optional number argument at i, or def.
func optNum(a []Value, i int, def float64) (float64, Value) {
	if i >= len(a) {
		return def, Null
	}
	return a[i].ToNum()
}

// lambdaOf checks that an argument is a lambda with the given number of parameters.
func lambdaOf(n Node, params int, fnName string) (lambdaNode, Value) {
	l, ok := n.(lambdaNode)
	if !ok {
		return l, Errf("#ERROR: " + fnName + " needs a lambda such as x => x * 2")
	}
	if len(l.params) != params {
		if params == 2 {
			return l, Errf("#ERROR: " + fnName + " needs a lambda with two parameters, such as (total, x) => total + x")
		}
		return l, Errf("#ERROR: " + fnName + " needs a lambda with one parameter, such as x => x * 2")
	}
	return l, Null
}

// call runs a lambda with its parameters bound to the values.
func call(env *Env, l lambdaNode, vals ...Value) Value {
	inner := env
	for i, p := range l.params {
		inner = inner.with(p, vals[i])
	}
	return eval(l.body, inner)
}

// itemsOf evaluates a list argument: a list, an empty value as no items, anything else as a list of one.
func itemsOf(env *Env, n Node) ([]Value, Value) {
	v := eval(n, env)
	if v.IsErr() {
		return nil, v
	}
	if v.K == KList {
		if len(v.L) > maxItems {
			return nil, Errf("#ERROR: the list is too long")
		}
		return v.L, Null
	}
	if v.IsEmpty() {
		return nil, Null
	}
	return []Value{v}, Null
}

// clampInt converts a formula number to an int without overflow: Go leaves int() of a
// float outside the int range undefined (negative on amd64), which made slices panic.
// The bound is far above any text or list length, so results match the TS twin.
func clampInt(f float64) int {
	const limit = 1 << 30
	switch {
	case math.IsNaN(f):
		return 0
	case f > limit:
		return limit
	case f < -limit:
		return -limit
	}
	return int(f)
}
