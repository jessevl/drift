// @file funcs_logic.go
// @description The logic functions of the formula language: if, ifs, switch, and and or (which stop at the first argument that decides, like && and ||), not, isEmpty, isError, ifError, coalesce, let and typeOf.
// Used by: the function registry (funcs.go).
package formula

func logicFunctions() map[string]fn {
	return map[string]fn{
		"if": func(env *Env, args []Node) Value {
			if len(args) < 2 || len(args) > 3 {
				return Errf("#ERROR: if needs a condition and one or two results")
			}
			c := eval(args[0], env)
			if c.IsErr() {
				return c
			}
			if c.Truthy() {
				return eval(args[1], env)
			}
			if len(args) == 3 {
				return eval(args[2], env)
			}
			return Null
		},
		"ifs": func(env *Env, args []Node) Value {
			i := 0
			for ; i+1 < len(args); i += 2 {
				c := eval(args[i], env)
				if c.IsErr() {
					return c
				}
				if c.Truthy() {
					return eval(args[i+1], env)
				}
			}
			if i < len(args) {
				return eval(args[i], env)
			}
			return Null
		},
		"switch": func(env *Env, args []Node) Value {
			if len(args) < 2 {
				return Errf("#ERROR: switch needs a value and at least one case")
			}
			x := eval(args[0], env)
			if x.IsErr() {
				return x
			}
			i := 1
			for ; i+1 < len(args); i += 2 {
				c := eval(args[i], env)
				if c.IsErr() {
					return c
				}
				if Equal(x, c) {
					return eval(args[i+1], env)
				}
			}
			if i < len(args) {
				return eval(args[i], env)
			}
			return Null
		},
		"and": shortCircuit(false),
		"or":  shortCircuit(true),
		"not": one(func(v Value) Value { return Bool(!v.Truthy()) }),
		"isempty": one(func(v Value) Value {
			return Bool(v.IsEmpty())
		}),
		"iserror": func(env *Env, args []Node) Value {
			if len(args) != 1 {
				return Errf("#ERROR: isError takes one argument")
			}
			return Bool(eval(args[0], env).IsErr())
		},
		"iferror": func(env *Env, args []Node) Value {
			if len(args) != 2 {
				return Errf("#ERROR: ifError needs a value and a fallback")
			}
			if v := eval(args[0], env); !v.IsErr() {
				return v
			}
			return eval(args[1], env)
		},
		"coalesce": func(env *Env, args []Node) Value {
			for _, a := range args {
				v := eval(a, env)
				if v.IsErr() {
					return v
				}
				if !v.IsEmpty() {
					return v
				}
			}
			return Null
		},
		"let": func(env *Env, args []Node) Value {
			if len(args) < 3 || len(args)%2 == 0 {
				return Errf("#ERROR: let needs names with values and a result, as in let(x, 5, x * 2)")
			}
			inner := env
			for i := 0; i+1 < len(args); i += 2 {
				name, ok := args[i].(refNode)
				if !ok || !name.bare {
					return Errf("#ERROR: let names a value with a plain word, as in let(x, 5, x * 2)")
				}
				inner = inner.with(name.name, eval(args[i+1], inner))
			}
			return eval(args[len(args)-1], inner)
		},
		"typeof": func(env *Env, args []Node) Value {
			if len(args) != 1 {
				return Errf("#ERROR: typeOf takes one argument")
			}
			return Str(kindName(eval(args[0], env)))
		},
	}
}

// shortCircuit is and (stop on the first false argument) and or (stop on the first true one). An error before the
// deciding argument is the result.
func shortCircuit(stopOn bool) fn {
	return func(env *Env, args []Node) Value {
		for _, a := range args {
			v := eval(a, env)
			if v.IsErr() {
				return v
			}
			if v.Truthy() == stopOn {
				return Bool(stopOn)
			}
		}
		return Bool(!stopOn)
	}
}

// kindName is what typeOf reports.
func kindName(v Value) string {
	switch v.K {
	case KNum:
		return "number"
	case KStr:
		if v.S == "" {
			return "empty"
		}
		return "text"
	case KBool:
		return "boolean"
	case KDate:
		return "date"
	case KList:
		return "list"
	case KRow:
		return "row"
	case KErr:
		return "error"
	}
	return "empty"
}
