// @file funcs_text.go
// @description The text functions of the formula language: joining, case (one character at a time, so ß stays ß and İ lowers to i), trimming, slicing by character, searching, splitting, the RE2 pattern functions, and conversion to text and numbers.
// Used by: the function registry (funcs.go).
package formula

import (
	"math"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// stringsRepeatLimit bounds repeat() and padStart() (in bytes of the result).
var stringsRepeatLimit = 10_000

func textFunctions() map[string]fn {
	return map[string]fn{
		"concat": eager(func(a []Value) Value { return joinText(a, "") }),
		"len": one(func(v Value) Value {
			if v.K == KList {
				return Num(float64(len(v.L)))
			}
			s, e := v.ToStr()
			if e.IsErr() {
				return e
			}
			return Num(float64(utf8.RuneCountInString(s)))
		}),
		"lower":  text1(func(s string) Value { return Str(strings.Map(unicode.ToLower, s)) }),
		"upper":  text1(func(s string) Value { return Str(strings.Map(unicode.ToUpper, s)) }),
		"proper": text1(func(s string) Value { return Str(proper(s)) }),
		"trim":   text1(func(s string) Value { return Str(trimText(s)) }),
		"left": eager(func(a []Value) Value {
			return sliceText(a, func(r []rune, n int) string { return string(r[:min(n, len(r))]) })
		}),
		"right": eager(func(a []Value) Value {
			return sliceText(a, func(r []rune, n int) string { return string(r[max(0, len(r)-n):]) })
		}),
		"mid": eager(func(a []Value) Value {
			if len(a) != 3 {
				return Errf("#ERROR: mid needs text, start and length")
			}
			s, e := a[0].ToStr()
			start, e2 := a[1].ToNum()
			count, e3 := a[2].ToNum()
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			r := []rune(s)
			from := clampInt(math.Max(1, start)) - 1
			if from >= len(r) || count <= 0 {
				return Str("")
			}
			return Str(string(r[from:min(len(r), from+clampInt(count))]))
		}),
		"padstart": eager(func(a []Value) Value {
			if len(a) < 2 || len(a) > 3 {
				return Errf("#ERROR: padStart needs text, a length and an optional pad text")
			}
			s, e := a[0].ToStr()
			n, e2 := a[1].ToNum()
			pad := " "
			var e3 Value
			if len(a) == 3 {
				pad, e3 = a[2].ToStr()
			}
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			if n > float64(stringsRepeatLimit) {
				return Errf("#NUM: the length is out of range")
			}
			missing := clampInt(n) - utf8.RuneCountInString(s)
			if missing <= 0 || pad == "" {
				return Str(s)
			}
			p := []rune(strings.Repeat(pad, missing/utf8.RuneCountInString(pad)+1))
			return Str(string(p[:missing]) + s)
		}),
		"replace": eager(func(a []Value) Value {
			if len(a) != 4 {
				return Errf("#ERROR: replace needs text, start, length and the new text")
			}
			s, e := a[0].ToStr()
			start, e2 := a[1].ToNum()
			count, e3 := a[2].ToNum()
			repl, e4 := a[3].ToStr()
			if err := firstErr(e, e2, e3, e4); err.IsErr() {
				return err
			}
			r := []rune(s)
			from := min(len(r), clampInt(math.Max(1, start))-1)
			to := min(len(r), from+clampInt(math.Max(0, count)))
			return Str(string(r[:from]) + repl + string(r[to:]))
		}),
		"substitute": eager(func(a []Value) Value {
			if len(a) != 3 {
				return Errf("#ERROR: substitute needs text, old and new")
			}
			s, e := a[0].ToStr()
			old, e2 := a[1].ToStr()
			nw, e3 := a[2].ToStr()
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			if old == "" {
				return Str(s)
			}
			return Str(strings.ReplaceAll(s, old, nw))
		}),
		"contains": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: contains needs two arguments")
			}
			if a[0].K == KList {
				for _, item := range a[0].L {
					if Equal(item, a[1]) {
						return Bool(true)
					}
				}
				return Bool(false)
			}
			return text2(a, strings.Contains)
		}),
		"startswith": eager(func(a []Value) Value { return text2(a, strings.HasPrefix) }),
		"endswith":   eager(func(a []Value) Value { return text2(a, strings.HasSuffix) }),
		"find": eager(func(a []Value) Value {
			if len(a) < 2 || len(a) > 3 {
				return Errf("#ERROR: find needs text, the text to find and an optional start")
			}
			s, e := a[0].ToStr()
			needle, e2 := a[1].ToStr()
			start, e3 := optNum(a, 2, 1)
			if err := firstErr(e, e2, e3); err.IsErr() {
				return err
			}
			r := []rune(s)
			from := clampInt(math.Max(1, start)) - 1
			if from > len(r) {
				return Num(0)
			}
			idx := strings.Index(string(r[from:]), needle)
			if idx < 0 {
				return Num(0)
			}
			return Num(float64(from + utf8.RuneCountInString(string(r[from:])[:idx]) + 1))
		}),
		"split": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: split needs text and a separator")
			}
			s, e := a[0].ToStr()
			sep, e2 := a[1].ToStr()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			if s == "" {
				return List(nil)
			}
			parts := strings.Split(s, sep)
			out := make([]Value, len(parts))
			for i, p := range parts {
				out[i] = Str(p)
			}
			return List(out)
		}),
		"join": eager(func(a []Value) Value {
			if len(a) < 1 || len(a) > 2 {
				return Errf("#ERROR: join needs a list and an optional separator")
			}
			sep := ", "
			if len(a) == 2 {
				s, e := a[1].ToStr()
				if e.IsErr() {
					return e
				}
				sep = s
			}
			if a[0].K != KList {
				return joinText(a[:1], sep)
			}
			return joinText(a[0].L, sep)
		}),
		"regextest": regexFn(2, func(re *regexp.Regexp, s string, _ []Value) Value { return Bool(re.MatchString(s)) }),
		"regexmatch": regexFn(2, func(re *regexp.Regexp, s string, _ []Value) Value {
			loc := re.FindStringIndex(s)
			if loc == nil {
				return Null
			}
			return Str(s[loc[0]:loc[1]])
		}),
		"regexreplace": regexFn(3, func(re *regexp.Regexp, s string, rest []Value) Value {
			repl, e := rest[0].ToStr()
			if e.IsErr() {
				return e
			}
			return Str(re.ReplaceAllLiteralString(s, repl))
		}),
		"repeat": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: repeat needs text and a count")
			}
			s, e := a[0].ToStr()
			n, e2 := a[1].ToNum()
			if err := firstErr(e, e2); err.IsErr() {
				return err
			}
			if n < 0 || n*float64(len(s)) > float64(stringsRepeatLimit) {
				return Errf("#NUM: the repeat count is out of range")
			}
			return Str(strings.Repeat(s, int(n)))
		}),
		"totext": one(func(v Value) Value {
			s, e := v.ToStr()
			if e.IsErr() {
				return e
			}
			return Str(s)
		}),
		"text": eager(func(a []Value) Value {
			if len(a) != 2 {
				return Errf("#ERROR: text needs a value and a format")
			}
			layout, e := a[1].ToStr()
			if e.IsErr() {
				return e
			}
			return formatText(a[0], layout)
		}),
		"tonumber": one(func(v Value) Value {
			n, e := v.ToNum()
			if e.IsErr() {
				return e
			}
			return Num(n)
		}),
	}
}

// proper upper-cases the first letter of each run of letters and lower-cases the others.
func proper(s string) string {
	var b strings.Builder
	prevLetter := false
	for _, r := range s {
		letter := unicode.IsLetter(r)
		switch {
		case letter && !prevLetter:
			b.WriteRune(unicode.ToUpper(r))
		case letter:
			b.WriteRune(unicode.ToLower(r))
		default:
			b.WriteRune(r)
		}
		prevLetter = letter
	}
	return b.String()
}

func joinText(a []Value, sep string) Value {
	parts := make([]string, 0, len(a))
	for _, v := range a {
		s, e := v.ToStr()
		if e.IsErr() {
			return e
		}
		parts = append(parts, s)
	}
	return Str(strings.Join(parts, sep))
}

// sliceText is left and right: text and a count of characters.
func sliceText(a []Value, f func(r []rune, n int) string) Value {
	if len(a) != 2 {
		return Errf("#ERROR: this function takes text and a count")
	}
	s, e := a[0].ToStr()
	n, e2 := a[1].ToNum()
	if err := firstErr(e, e2); err.IsErr() {
		return err
	}
	return Str(f([]rune(s), clampInt(math.Max(0, n))))
}

// regexFn reads text and a pattern (plus the rest of the arguments) and checks both against the shared limits.
func regexFn(args int, f func(re *regexp.Regexp, s string, rest []Value) Value) fn {
	return eager(func(a []Value) Value {
		if len(a) != args {
			if args == 3 {
				return Errf("#ERROR: regexReplace needs text, a pattern and the replacement")
			}
			return Errf("#ERROR: this function needs text and a pattern")
		}
		s, e := a[0].ToStr()
		pat, e2 := a[1].ToStr()
		if err := firstErr(e, e2); err.IsErr() {
			return err
		}
		if e := regexText(s); e.IsErr() {
			return e
		}
		re, e3 := compilePattern(pat)
		if e3.IsErr() {
			return e3
		}
		return f(re, s, a[2:])
	})
}
