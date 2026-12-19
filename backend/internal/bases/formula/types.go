// @file types.go
// @description Static result types: what kind of value a formula returns (number, text, boolean, date or list), read from the expression, the result rules of the function manifest and the types of the fields it references. The base code stores the result on the field (`config.resultType`) so filters, sorts, groups, aggregates and display treat a computed field like a typed one.
// Used by: the base calc code (the document hook), the conformance tests. Mirrored by frontend/src/items/bases/formula/types.ts.
package formula

import "strconv"

// The result types a field can carry. TAny is what inference cannot pin down; it is stored as text.
const (
	TNumber  = "number"
	TText    = "text"
	TBoolean = "boolean"
	TDate    = "date"
	TList    = "list"
	TRow     = "row"
	TAny     = "any"
	TEmpty   = "empty"
)

// Type is a result type; a list also says what its items are when that is known.
type Type struct {
	Kind string
	Item string
}

// T makes a plain type.
func T(kind string) Type { return Type{Kind: kind} }

// ListOf makes a list type.
func ListOf(item string) Type { return Type{Kind: TList, Item: item} }

// Stored is the type as a field stores it: number, text, boolean, date or list (anything unknown is text).
func (t Type) Stored() string {
	switch t.Kind {
	case TNumber, TText, TBoolean, TDate, TList:
		return t.Kind
	}
	return TText
}

// typeScope is a chain of names bound by lambdas and let, with their types.
type typeScope struct {
	name string
	t    Type
	next *typeScope
}

func (s *typeScope) get(name string) (Type, bool) {
	for ; s != nil; s = s.next {
		if s.name == name {
			return s.t, true
		}
	}
	return Type{}, false
}

// Infer returns the result type of a formula. ref gives the type of a field reference (ok false for an unknown one).
func Infer(n Node, ref func(name string) (Type, bool)) Type {
	return infer(n, nil, ref)
}

func infer(n Node, scope *typeScope, ref func(string) (Type, bool)) Type {
	switch t := n.(type) {
	case numNode:
		return T(TNumber)
	case strNode:
		return T(TText)
	case boolNode:
		return T(TBoolean)
	case refNode:
		if t.bare {
			if x, ok := scope.get(t.name); ok {
				return x
			}
		}
		if ref != nil {
			if x, ok := ref(t.name); ok {
				return x
			}
		}
		return T(TAny)
	case unaryNode:
		if t.op == "!" {
			return T(TBoolean)
		}
		return T(TNumber)
	case binNode:
		switch t.op {
		case "&&", "||", "=", "==", "!=", "<", "<=", ">", ">=":
			return T(TBoolean)
		case "&":
			return T(TText)
		case "+", "-":
			l, r := infer(t.l, scope, ref), infer(t.r, scope, ref)
			switch {
			case l.Kind == TDate && r.Kind == TDate && t.op == "-":
				return T(TNumber)
			case l.Kind == TDate && r.Kind != TDate, r.Kind == TDate && l.Kind != TDate && t.op == "+":
				return T(TDate)
			}
		}
		return T(TNumber)
	case memberNode:
		x := infer(t.x, scope, ref)
		if x.Kind == TList {
			return ListOf(TAny)
		}
		return T(TAny)
	case lambdaNode:
		return T(TAny)
	case callNode:
		return inferCall(t, scope, ref)
	}
	return T(TAny)
}

func inferCall(t callNode, scope *typeScope, ref func(string) (Type, bool)) Type {
	spec, ok := specByName[t.name]
	if !ok {
		return T(TAny)
	}
	arg := func(i int) Type {
		if i < len(t.args) {
			return infer(t.args[i], scope, ref)
		}
		return T(TEmpty)
	}
	rule := spec.Result
	switch {
	case rule == TList && t.name == "split":
		return ListOf(TText)
	case rule == TList:
		return ListOf(TAny)
	case rule == "branches":
		return union(branchTypes(t, scope, ref))
	case rule == "minmax":
		if allDates(t.args, scope, ref) {
			return T(TDate)
		}
		return T(TNumber)
	case len(rule) > 4 && rule[:4] == "arg:":
		return arg(ruleIndex(rule))
	case len(rule) > 5 && rule[:5] == "item:":
		x := arg(ruleIndex(rule))
		if x.Kind == TList {
			if x.Item == "" {
				return T(TAny)
			}
			return T(x.Item)
		}
		return x
	case len(rule) > 7 && rule[:7] == "lambda:":
		i := ruleIndex(rule)
		if i < len(t.args) {
			if l, ok := t.args[i].(lambdaNode); ok && len(l.params) == 1 {
				body := infer(l.body, &typeScope{l.params[0], itemOf(arg(0)), scope}, ref)
				return ListOf(body.Kind)
			}
		}
		return ListOf(TAny)
	}
	return T(rule)
}

func ruleIndex(rule string) int {
	i := len(rule) - 1
	n, _ := strconv.Atoi(rule[i:])
	return n
}

// itemOf is the type of an item of a list type (a non-list stands for itself, as the list functions treat it).
func itemOf(t Type) Type {
	if t.Kind == TList {
		if t.Item == "" {
			return T(TAny)
		}
		return T(t.Item)
	}
	return t
}

// branchTypes lists the types of the values a branching function can return.
func branchTypes(t callNode, scope *typeScope, ref func(string) (Type, bool)) []Type {
	at := func(i int) Type { return infer(t.args[i], scope, ref) }
	var out []Type
	switch t.name {
	case "if":
		for i := 1; i < len(t.args); i++ {
			out = append(out, at(i))
		}
	case "ifs":
		for i := 1; i < len(t.args); i += 2 {
			out = append(out, at(i))
		}
		if len(t.args)%2 == 1 {
			out = append(out, at(len(t.args)-1))
		}
	case "switch":
		for i := 2; i < len(t.args); i += 2 {
			out = append(out, at(i))
		}
		if len(t.args) > 1 && len(t.args)%2 == 0 {
			out = append(out, at(len(t.args)-1))
		}
	case "let":
		inner := scope
		for i := 0; i+1 < len(t.args); i += 2 {
			if name, ok := t.args[i].(refNode); ok {
				inner = &typeScope{name.name, infer(t.args[i+1], inner, ref), inner}
			}
		}
		if len(t.args) > 0 {
			out = append(out, infer(t.args[len(t.args)-1], inner, ref))
		}
	default: // coalesce, iferror
		for i := range t.args {
			out = append(out, at(i))
		}
	}
	return out
}

// union is the common type of branches: empty branches do not count, and two different kinds are unknown.
func union(ts []Type) Type {
	out := T(TEmpty)
	for _, t := range ts {
		switch {
		case t.Kind == TEmpty:
		case out.Kind == TEmpty:
			out = t
		case out.Kind != t.Kind:
			return T(TAny)
		case out.Item != t.Item:
			out.Item = TAny
		}
	}
	return out
}

// allDates reports whether every argument of min or max is a date or a list of dates.
func allDates(args []Node, scope *typeScope, ref func(string) (Type, bool)) bool {
	if len(args) == 0 {
		return false
	}
	for _, a := range args {
		t := infer(a, scope, ref)
		if !(t.Kind == TDate || (t.Kind == TList && t.Item == TDate)) {
			return false
		}
	}
	return true
}
