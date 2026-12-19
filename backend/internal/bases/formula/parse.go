// @file parse.go
// @description The lexer and parser of the formula language: `{Field}` references, bare field names, numbers (`1e3`, `.5`), texts, operators with the usual precedence, function calls, method calls and field access with a dot (`{Orders}.filter(o => o.Paid).sum(o => o.Amount)`), and lambdas with one or more parameters (`x => x * 2`, `(t, x) => t + x`), producing a small syntax tree.
// Used by: the evaluator, the reference extractor, the type inference, the base calc code.
//
// Precedence, lowest first: `||`, `&&`, comparisons (`= == != < <= > >=`), `&` (text join), `+ -`, `* / %`, `^`
// (right associative), unary `- !`, then `.` access and calls. So `-2^2` is -4. Mirrored by
// frontend/src/items/bases/formula/parse.ts.
package formula

import (
	"fmt"
	"strconv"
	"strings"
	"unicode"
)

// Node is a syntax tree node.
type Node interface{}

type (
	numNode  struct{ v float64 }
	strNode  struct{ v string }
	boolNode struct{ v bool }
	// refNode is a field reference: the text inside `{}`, or a bare word (a lambda parameter, a let name or a field
	// name). pos is its character offset in the source.
	refNode struct {
		name string
		bare bool
		pos  int
	}
	unaryNode struct {
		op string
		x  Node
	}
	binNode struct {
		op   string
		l, r Node
	}
	callNode struct {
		name string
		args []Node
	}
	lambdaNode struct {
		params []string
		body   Node
	}
	// memberNode reads a field of a related row (`o.Amount`); over a list it reads the field of every row.
	memberNode struct {
		x    Node
		name string
	}
)

type token struct {
	kind string // num, str, ref, ident, op, eof
	text string
	num  float64
	pos  int
}

// isSpace is the white space between tokens: Unicode spaces and the byte order mark.
func isSpace(r rune) bool { return unicode.IsSpace(r) || r == '\uFEFF' }

func isDigit(r rune) bool { return r >= '0' && r <= '9' }

// lexNumber reads digits, an optional fraction and an optional exponent from i (which is a digit, or a point followed
// by a digit) and returns the end.
func lexNumber(rs []rune, i int) int {
	for i < len(rs) && isDigit(rs[i]) {
		i++
	}
	if i+1 < len(rs) && rs[i] == '.' && isDigit(rs[i+1]) {
		i++
		for i < len(rs) && isDigit(rs[i]) {
			i++
		}
	}
	if i < len(rs) && (rs[i] == 'e' || rs[i] == 'E') {
		j := i + 1
		if j < len(rs) && (rs[j] == '+' || rs[j] == '-') {
			j++
		}
		if j < len(rs) && isDigit(rs[j]) {
			for j < len(rs) && isDigit(rs[j]) {
				j++
			}
			i = j
		}
	}
	return i
}

func lex(src string) ([]token, error) {
	rs := []rune(src)
	var out []token
	i := 0
	for i < len(rs) {
		c := rs[i]
		switch {
		case isSpace(c):
			i++
		case isDigit(c) || (c == '.' && i+1 < len(rs) && isDigit(rs[i+1])):
			start := i
			i = lexNumber(rs, i)
			n, _ := strconv.ParseFloat(string(rs[start:i]), 64)
			out = append(out, token{kind: "num", num: n, pos: start})
		case c == '"' || c == '\'':
			start := i
			i++
			var b strings.Builder
			closed := false
			for i < len(rs) {
				if rs[i] == '\\' && i+1 < len(rs) {
					switch rs[i+1] {
					case 'n':
						b.WriteRune('\n')
					case 't':
						b.WriteRune('\t')
					default:
						b.WriteRune(rs[i+1])
					}
					i += 2
					continue
				}
				if rs[i] == c {
					closed = true
					i++
					break
				}
				b.WriteRune(rs[i])
				i++
			}
			if !closed {
				return nil, fmt.Errorf("the text starting at %d is not closed", start)
			}
			out = append(out, token{kind: "str", text: b.String(), pos: start})
		case c == '{':
			start := i
			i++
			var b strings.Builder
			for i < len(rs) && rs[i] != '}' {
				b.WriteRune(rs[i])
				i++
			}
			if i >= len(rs) {
				return nil, fmt.Errorf("the field reference at %d is not closed", start)
			}
			i++
			out = append(out, token{kind: "ref", text: strings.TrimSpace(b.String()), pos: start})
		case unicode.IsLetter(c) || c == '_':
			start := i
			for i < len(rs) && (unicode.IsLetter(rs[i]) || unicode.IsDigit(rs[i]) || rs[i] == '_') {
				i++
			}
			out = append(out, token{kind: "ident", text: string(rs[start:i]), pos: start})
		default:
			two := ""
			if i+1 < len(rs) {
				two = string(rs[i : i+2])
			}
			switch two {
			case "||", "&&", "==", "!=", "<=", ">=", "=>":
				out = append(out, token{kind: "op", text: two, pos: i})
				i += 2
				continue
			}
			if strings.ContainsRune("+-*/%^&!()<>=,.", c) {
				out = append(out, token{kind: "op", text: string(c), pos: i})
				i++
				continue
			}
			return nil, fmt.Errorf("unexpected %q at %d", string(c), i)
		}
	}
	return append(out, token{kind: "eof", pos: len(rs)}), nil
}

type parser struct {
	toks  []token
	i     int
	err   error
	depth int
}

func (p *parser) peek() token { return p.toks[p.i] }
func (p *parser) next() token {
	t := p.toks[p.i]
	if t.kind != "eof" {
		p.i++
	}
	return t
}
func (p *parser) isOp(s string) bool { t := p.peek(); return t.kind == "op" && t.text == s }
func (p *parser) fail(format string, a ...any) Node {
	if p.err == nil {
		p.err = fmt.Errorf(format, a...)
	}
	return nil
}

// Parse reads a formula. An empty formula is an error; so is anything left over after the expression.
func Parse(src string) (Node, error) {
	if strings.TrimSpace(src) == "" {
		return nil, fmt.Errorf("the formula is empty")
	}
	toks, err := lex(src)
	if err != nil {
		return nil, err
	}
	p := &parser{toks: toks}
	n := p.or()
	if p.err == nil && p.peek().kind != "eof" {
		p.fail("unexpected %q at %d", p.peek().text, p.peek().pos)
	}
	if p.err != nil {
		return nil, p.err
	}
	return n, nil
}

func (p *parser) binary(sub func() Node, ops ...string) Node {
	l := sub()
	for p.err == nil {
		matched := ""
		for _, o := range ops {
			if p.isOp(o) {
				matched = o
			}
		}
		if matched == "" {
			return l
		}
		p.next()
		l = binNode{op: matched, l: l, r: sub()}
	}
	return l
}

func (p *parser) or() Node {
	p.depth++
	defer func() { p.depth-- }()
	if p.depth > maxDepth {
		return p.fail("the formula is nested too deeply")
	}
	return p.binary(p.and, "||")
}
func (p *parser) and() Node    { return p.binary(p.cmp, "&&") }
func (p *parser) cmp() Node    { return p.binary(p.concat, "==", "=", "!=", "<=", ">=", "<", ">") }
func (p *parser) concat() Node { return p.binary(p.add, "&") }
func (p *parser) add() Node    { return p.binary(p.mul, "+", "-") }
func (p *parser) mul() Node    { return p.binary(p.unary, "*", "/", "%") }

func (p *parser) unary() Node {
	if p.isOp("-") || p.isOp("!") {
		op := p.next().text
		return unaryNode{op: op, x: p.unary()}
	}
	return p.pow()
}

func (p *parser) pow() Node {
	base := p.postfix()
	if p.err == nil && p.isOp("^") {
		p.next()
		return binNode{op: "^", l: base, r: p.unary()}
	}
	return base
}

// postfix reads `.name` field access and `.fn(args)` method calls, which pass the value as the first argument.
func (p *parser) postfix() Node {
	x := p.primary()
	for p.err == nil && p.isOp(".") {
		p.next()
		t := p.next()
		if t.kind != "ident" && t.kind != "ref" {
			return p.fail("expected a field or function name after . at %d", t.pos)
		}
		if t.kind == "ident" && p.isOp("(") {
			p.next()
			args := p.args(t.text)
			x = callNode{name: strings.ToLower(t.text), args: append([]Node{x}, args...)}
			continue
		}
		x = memberNode{x: x, name: t.text}
	}
	return x
}

// args reads call arguments after the opening parenthesis, through the closing one.
func (p *parser) args(name string) []Node {
	var args []Node
	if !p.isOp(")") {
		for {
			args = append(args, p.or())
			if p.err != nil || !p.isOp(",") {
				break
			}
			p.next()
		}
	}
	if p.err == nil && !p.isOp(")") {
		p.fail("expected ) after the arguments of %s", name)
		return nil
	}
	p.next()
	return args
}

// lambdaParams reports the parameters of a `(a, b) => ...` lambda starting at the current `(`, or nil.
func (p *parser) lambdaParams() []string {
	var params []string
	j := p.i + 1
	for {
		if j >= len(p.toks) || p.toks[j].kind != "ident" {
			return nil
		}
		params = append(params, p.toks[j].text)
		j++
		if j < len(p.toks) && p.toks[j].kind == "op" && p.toks[j].text == "," {
			j++
			continue
		}
		break
	}
	if j+1 < len(p.toks) && p.toks[j].kind == "op" && p.toks[j].text == ")" && p.toks[j+1].kind == "op" && p.toks[j+1].text == "=>" {
		p.i = j + 2
		return params
	}
	return nil
}

func (p *parser) primary() Node {
	if p.isOp("(") {
		if params := p.lambdaParams(); params != nil {
			return lambdaNode{params: params, body: p.or()}
		}
	}
	t := p.next()
	switch t.kind {
	case "num":
		return numNode{t.num}
	case "str":
		return strNode{t.text}
	case "ref":
		if t.text == "" {
			return p.fail("an empty field reference at %d", t.pos)
		}
		return refNode{name: t.text, pos: t.pos}
	case "ident":
		if p.isOp("=>") {
			p.next()
			return lambdaNode{params: []string{t.text}, body: p.or()}
		}
		if p.isOp("(") {
			p.next()
			args := p.args(t.text)
			return callNode{name: strings.ToLower(t.text), args: args}
		}
		switch strings.ToLower(t.text) {
		case "true":
			return boolNode{true}
		case "false":
			return boolNode{false}
		}
		return refNode{name: t.text, bare: true, pos: t.pos} // a lambda parameter, a let name, or a field of that name
	case "op":
		if t.text == "(" {
			n := p.or()
			if p.err == nil && !p.isOp(")") {
				return p.fail("expected ) at %d", p.peek().pos)
			}
			p.next()
			return n
		}
	}
	return p.fail("unexpected %q at %d", t.text, t.pos)
}

// Refs lists the field references of a formula, each once, in order of first use: the text inside `{}` and the bare
// words that are not lambda parameters or let names (a bare word names a field when no parameter has that name).
// Field names after a dot belong to related rows and are not listed.
func Refs(n Node) []string {
	var out []string
	seen := map[string]bool{}
	walkRefs(n, nil, func(r refNode) {
		if !seen[r.name] {
			seen[r.name] = true
			out = append(out, r.name)
		}
	})
	return out
}

// scopeNames is a chain of names bound by lambdas and let.
type scopeNames struct {
	name string
	next *scopeNames
}

func (s *scopeNames) has(name string) bool {
	for ; s != nil; s = s.next {
		if s.name == name {
			return true
		}
	}
	return false
}

// walkRefs calls f for every field reference (not a bound name) in source order.
func walkRefs(n Node, scope *scopeNames, f func(refNode)) {
	switch t := n.(type) {
	case refNode:
		if !(t.bare && scope.has(t.name)) {
			f(t)
		}
	case unaryNode:
		walkRefs(t.x, scope, f)
	case binNode:
		walkRefs(t.l, scope, f)
		walkRefs(t.r, scope, f)
	case memberNode:
		walkRefs(t.x, scope, f)
	case callNode:
		if t.name == "let" {
			inner := scope
			for i := 0; i+1 < len(t.args); i += 2 {
				walkRefs(t.args[i+1], inner, f)
				if name, ok := t.args[i].(refNode); ok && name.bare {
					inner = &scopeNames{name.name, inner}
				}
			}
			if len(t.args)%2 == 1 {
				walkRefs(t.args[len(t.args)-1], inner, f)
			}
			return
		}
		for _, a := range t.args {
			walkRefs(a, scope, f)
		}
	case lambdaNode:
		inner := scope
		for _, p := range t.params {
			inner = &scopeNames{p, inner}
		}
		walkRefs(t.body, inner, f)
	}
}

// UsesNow reports whether the formula calls now() or today(), so its value changes with the clock.
func UsesNow(n Node) bool {
	found := false
	var walk func(n Node)
	walk = func(n Node) {
		switch t := n.(type) {
		case unaryNode:
			walk(t.x)
		case binNode:
			walk(t.l)
			walk(t.r)
		case memberNode:
			walk(t.x)
		case callNode:
			if t.name == "now" || t.name == "today" {
				found = true
			}
			for _, a := range t.args {
				walk(a)
			}
		case lambdaNode:
			walk(t.body)
		}
	}
	walk(n)
	return found
}
