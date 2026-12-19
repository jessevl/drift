// @file regex.go
// @description The patterns of regexTest, regexMatch and regexReplace: RE2 syntax (Go's regexp), with the limits both engines share: flags only in one group at the very start (`(?i)`, `(?s)`, `(?m)` and their combinations), a pattern of at most 500 characters and a text of at most 100,000 characters. The TypeScript twin translates the same subset to a JavaScript pattern and refuses the rest, so a formula gives the same answer on the server and on a device.
// Used by: the regex functions.
package formula

import (
	"regexp"
	"strings"
	"sync"
	"unicode/utf8"
)

const (
	maxPattern   = 500
	maxRegexText = 100_000
)

var (
	regexMu    sync.Mutex
	regexCache = map[string]*regexp.Regexp{}
)

// compilePattern checks a pattern against the shared subset and compiles it (cached; the same few patterns run on
// every row). It returns an error value for a pattern either engine would refuse.
func compilePattern(pat string) (*regexp.Regexp, Value) {
	if utf8.RuneCountInString(pat) > maxPattern {
		return nil, Errf("#VALUE: the pattern is too long")
	}
	if msg := patternProblem(pat); msg != "" {
		return nil, Errf("#VALUE: " + msg)
	}
	regexMu.Lock()
	re, ok := regexCache[pat]
	regexMu.Unlock()
	if ok {
		return re, Null
	}
	re, err := regexp.Compile(pat)
	if err != nil {
		return nil, Errf("#VALUE: the pattern is not valid")
	}
	regexMu.Lock()
	if len(regexCache) > 500 {
		regexCache = map[string]*regexp.Regexp{}
	}
	regexCache[pat] = re
	regexMu.Unlock()
	return re, Null
}

// patternProblem finds what the shared subset refuses that Go would accept: a flag group anywhere but at the start, a
// scoped flag group `(?i:...)`, the ungreedy flag U, and negated POSIX classes `[[:^alpha:]]`.
func patternProblem(pat string) string {
	rs := []rune(pat)
	inClass := false
	for i := 0; i < len(rs); i++ {
		c := rs[i]
		switch {
		case c == '\\':
			i++ // the escaped character is never syntax
		case inClass:
			if c == ']' {
				inClass = false
			} else if c == '[' && strings.HasPrefix(string(rs[i:]), "[:^") {
				return "negated character class names are not supported"
			}
		case c == '[':
			inClass = true
			// A ] right after [ or [^ is a literal.
			if i+1 < len(rs) && rs[i+1] == '^' {
				i++
			}
			if i+1 < len(rs) && rs[i+1] == ']' {
				i++
			}
		case c == '(' && i+1 < len(rs) && rs[i+1] == '?':
			j := i + 2
			for j < len(rs) && strings.ContainsRune("imsU-", rs[j]) {
				j++
			}
			if j == i+2 {
				continue // (?: (?P< (?< and the like
			}
			flags := string(rs[i+2 : j])
			if j < len(rs) && rs[j] == ')' && i == 0 && strings.Trim(flags, "ims") == "" {
				i = j
				continue
			}
			return "pattern flags must come first, as in (?i)abc"
		}
	}
	return ""
}

// regexText checks the length of the text a pattern runs on.
func regexText(s string) Value {
	if utf8.RuneCountInString(s) > maxRegexText {
		return Errf("#VALUE: the text is too long for a pattern")
	}
	return Null
}
