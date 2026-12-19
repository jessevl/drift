// @file eval.go
// @description The evaluator: runs a parsed formula against a row through an `Env` (the clock, the base's time zone, a resolver for field references and one for the fields of related rows). Operators (with date ± days), short-circuit logic, lambdas for the list functions, field access over related rows, and the entry points `Eval`, `Run` and the parse cache.
// Used by: the base calc code and the conformance tests.
//
// An evaluation never panics and never returns a Go error: a failure is an error Value, which flows through the rest
// of the formula. Calls nest at most 64 deep and a text or list stays under a million items, so a hostile formula
// cannot run away.
package formula

import (
	"fmt"
	"math"
	"sync"
	"time"
)

const (
	maxDepth = 64
	maxItems = 1_000_000
)

// Env is what a formula can see: the current time (for now() and today()), the base's time zone (the day today()
// returns; UTC when nil), the value of a field reference and the fields of related rows. A reference is the text
// inside `{}` or a bare field name; the resolver maps a field id or name to its value.
type Env struct {
	Now time.Time
	Loc *time.Location
	Ref func(name string) (Value, bool)
	// Member reads a field (by name or id) of a related row; ok is false when the row's base has no such field.
	Member func(row Value, name string) (Value, bool)

	locals *local
	depth  int
}

// local is one name bound by a lambda or let; the chain is shared, so binding is one allocation.
type local struct {
	name string
	v    Value
	next *local
}

func (e *Env) with(name string, v Value) *Env {
	return &Env{Now: e.Now, Loc: e.Loc, Ref: e.Ref, Member: e.Member, locals: &local{name, v, e.locals}, depth: e.depth}
}

func (e *Env) lookup(name string) (Value, bool) {
	for l := e.locals; l != nil; l = l.next {
		if l.name == name {
			return l.v, true
		}
	}
	return Null, false
}

// Eval runs a parsed formula. A lambda on its own is an error (lambdas are arguments of the list functions).
func Eval(n Node, env *Env) (out Value) {
	if env == nil {
		env = &Env{}
	}
	defer func() {
		if r := recover(); r != nil {
			out = Errf(fmt.Sprintf("#ERROR: %v", r))
		}
	}()
	return eval(n, env)
}

func eval(n Node, env *Env) Value {
	env.depth++
	defer func() { env.depth-- }()
	if env.depth > maxDepth {
		return Errf("#ERROR: the formula is nested too deeply")
	}
	switch t := n.(type) {
	case numNode:
		return Num(t.v)
	case strNode:
		return Str(t.v)
	case boolNode:
		return Bool(t.v)
	case refNode:
		if t.bare {
			if v, ok := env.lookup(t.name); ok {
				return v
			}
		}
		if env.Ref != nil {
			if v, ok := env.Ref(t.name); ok {
				return v
			}
		}
		return Errf("#NAME: unknown field or name " + t.name)
	case unaryNode:
		x := eval(t.x, env)
		if x.IsErr() {
			return x
		}
		if t.op == "!" {
			return Bool(!x.Truthy())
		}
		f, e := x.ToNum()
		if e.IsErr() {
			return e
		}
		return Num(-f)
	case binNode:
		return evalBinary(t, env)
	case memberNode:
		x := eval(t.x, env)
		if x.IsErr() {
			return x
		}
		return member(env, x, t.name)
	case callNode:
		fn, ok := functions[t.name]
		if !ok {
			return Errf("#NAME: unknown function " + t.name)
		}
		return fn(env, t.args)
	case lambdaNode:
		return Errf("#ERROR: a lambda can only be an argument of a list function")
	}
	return Errf("#ERROR: unsupported expression")
}

// member reads a field of a related row, or of every row of a list (a field holding a list adds its items).
func member(env *Env, x Value, name string) Value {
	switch x.K {
	case KNull:
		return Null
	case KRow:
		if env.Member == nil {
			return Errf("#REF: related rows are not available here")
		}
		if v, ok := env.Member(x, name); ok {
			return v
		}
		return Errf("#NAME: unknown field " + name + " in the related rows")
	case KList:
		if len(x.L) > maxItems {
			return Errf("#ERROR: the list is too long")
		}
		out := make([]Value, 0, len(x.L))
		for _, item := range x.L {
			v := member(env, item, name)
			if v.IsErr() {
				return v
			}
			if v.K == KList {
				out = append(out, v.L...)
			} else {
				out = append(out, v)
			}
		}
		return List(out)
	}
	return Errf("#VALUE: ." + name + " needs a related row")
}

func evalBinary(t binNode, env *Env) Value {
	switch t.op {
	case "&&", "||":
		l := eval(t.l, env)
		if l.IsErr() {
			return l
		}
		if (t.op == "&&" && !l.Truthy()) || (t.op == "||" && l.Truthy()) {
			return Bool(l.Truthy())
		}
		r := eval(t.r, env)
		if r.IsErr() {
			return r
		}
		return Bool(r.Truthy())
	}
	l := eval(t.l, env)
	if l.IsErr() {
		return l
	}
	r := eval(t.r, env)
	if r.IsErr() {
		return r
	}
	switch t.op {
	case "=", "==":
		return Bool(Equal(l, r))
	case "!=":
		return Bool(!Equal(l, r))
	case "<", "<=", ">", ">=":
		c, e := Compare(l, r)
		if e.IsErr() {
			return e
		}
		switch t.op {
		case "<":
			return Bool(c < 0)
		case "<=":
			return Bool(c <= 0)
		case ">":
			return Bool(c > 0)
		}
		return Bool(c >= 0)
	case "&":
		a, e := l.ToStr()
		if e.IsErr() {
			return e
		}
		b, e := r.ToStr()
		if e.IsErr() {
			return e
		}
		return Str(a + b)
	case "+", "-":
		if v, ok := dateArith(t.op, l, r); ok {
			return v
		}
	}
	a, e := l.ToNum()
	if e.IsErr() {
		return e
	}
	b, e := r.ToNum()
	if e.IsErr() {
		return e
	}
	switch t.op {
	case "+":
		return Num(a + b)
	case "-":
		return Num(a - b)
	case "*":
		return Num(a * b)
	case "/":
		if b == 0 {
			return Errf("#DIV/0")
		}
		return Num(a / b)
	case "%":
		if b == 0 {
			return Errf("#DIV/0")
		}
		return Num(math.Mod(a, b))
	case "^":
		return numResult(math.Pow(a, b))
	}
	return Errf("#ERROR: unknown operator " + t.op)
}

// dateArith handles a date plus or minus a number of days (whole days; the shape of the date is kept) and a date
// minus a date (the days between them, with a fraction for times). ok is false when neither side is a date.
func dateArith(op string, l, r Value) (Value, bool) {
	switch {
	case l.K == KDate && r.K == KDate && op == "-":
		a, _, e := dateOf(l)
		b, _, e2 := dateOf(r)
		if err := firstErr(e, e2); err.IsErr() {
			return err, true
		}
		return Num(float64(a.Sub(b).Milliseconds()) / 86_400_000), true
	case l.K == KDate && r.K != KDate, l.K != KDate && r.K == KDate && op == "+":
		d, n := l, r
		if r.K == KDate {
			d, n = r, l
		}
		t, hasTime, e := dateOf(d)
		days, e2 := n.ToNum()
		if err := firstErr(e, e2); err.IsErr() {
			return err, true
		}
		if op == "-" {
			days = -days
		}
		out, _ := addUnits(t, clampInt(math.Trunc(days)), "day")
		return Date(formatDate(out, hasTime)), true
	}
	return Null, false
}

// numResult turns NaN and infinity into an error value.
func numResult(f float64) Value {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return Errf("#NUM: the result is not a number")
	}
	return Num(f)
}

// parsed is a parse result kept by ParseCached.
type parsed struct {
	n   Node
	err error
}

var (
	parseMu    sync.Mutex
	parseCache = map[string]parsed{}
)

// ParseCached parses a formula once per expression text: a recompute evaluates the same few expressions on every row.
// The cache is bounded (it starts over past 2,000 expressions).
func ParseCached(src string) (Node, error) {
	parseMu.Lock()
	hit, ok := parseCache[src]
	parseMu.Unlock()
	if ok {
		return hit.n, hit.err
	}
	n, err := Parse(src)
	parseMu.Lock()
	if len(parseCache) >= 2000 {
		parseCache = map[string]parsed{}
	}
	parseCache[src] = parsed{n, err}
	parseMu.Unlock()
	return n, err
}

// Run parses (through the cache) and evaluates in one step; a syntax error is an error value. A panic inside a
// function becomes an error value, so one bad formula cannot fail the write that recomputes its row.
func Run(src string, env *Env) Value {
	n, err := ParseCached(src)
	if err != nil {
		return Errf("#SYNTAX: " + err.Error())
	}
	return Eval(n, env)
}
