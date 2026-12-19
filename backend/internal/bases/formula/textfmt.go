// @file textfmt.go
// @description text(value, format): numbers and dates written with Excel-like format codes, a sane subset. Numbers: `0` (a digit always shown), `#` (a digit shown when needed), `.`, `,` (thousands grouping; trailing commas divide by 1,000), `%`, `E+00` exponents, up to three `;` sections (positive, negative, zero), quoted literals and `\` escapes. Dates: yyyy yy, mmmm mmm mm m (minutes after h or before s), dddd ddd dd d, hh h, ss s and AM/PM.
// Used by: the text() function.
//
// Rounding is half away from zero, done before the digits are written, so both engines print the same digits.
package formula

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// formatText writes a value with a format code. A text that is not a number is returned as it is.
func formatText(v Value, layout string) Value {
	if v.K == KErr {
		return v
	}
	if isDateLayout(layout) {
		if v.K == KDate || v.K == KStr {
			if t, _, ok := parseDate(v.S); ok {
				return Str(formatExcelDate(t, layout))
			}
		}
	}
	switch v.K {
	case KNull, KNum, KBool:
		n, _ := v.ToNum()
		return Str(formatExcelNumber(n, layout))
	case KStr:
		if n, e := v.ToNum(); !e.IsErr() && trimText(v.S) != "" {
			return Str(formatExcelNumber(n, layout))
		}
	}
	s, e := v.ToStr()
	if e.IsErr() {
		return e
	}
	return Str(s)
}

// layoutPart is one piece of a format: a literal or a code character.
type layoutPart struct {
	lit  string
	code rune
}

// splitLayout reads a format into literal pieces (quoted text, `\` escapes) and code characters.
func splitLayout(layout string) []layoutPart {
	var out []layoutPart
	rs := []rune(layout)
	for i := 0; i < len(rs); i++ {
		switch c := rs[i]; {
		case c == '"':
			j := i + 1
			for j < len(rs) && rs[j] != '"' {
				j++
			}
			out = append(out, layoutPart{lit: string(rs[i+1 : min(j, len(rs))])})
			i = j
		case c == '\\' && i+1 < len(rs):
			out = append(out, layoutPart{lit: string(rs[i+1])})
			i++
		default:
			out = append(out, layoutPart{code: c})
		}
	}
	return out
}

// isDateLayout reports whether a format is for dates: it has y, d, h or s codes, or m without digit placeholders.
func isDateLayout(layout string) bool {
	hasM, hasDigit := false, false
	for _, p := range splitLayout(layout) {
		switch unicode.ToLower(p.code) {
		case 'y', 'd', 'h', 's':
			return true
		case 'm':
			hasM = true
		case '0', '#':
			hasDigit = true
		}
	}
	return hasM && !hasDigit
}

func formatExcelDate(t time.Time, layout string) string {
	parts := splitLayout(layout)
	type tok struct {
		lit  string
		code string // y m d h s ampm, repeated for width
	}
	var toks []tok
	ampm := false
	for i := 0; i < len(parts); i++ {
		p := parts[i]
		if p.code == 0 {
			toks = append(toks, tok{lit: p.lit})
			continue
		}
		rest := ""
		for _, q := range parts[i:min(len(parts), i+5)] {
			if q.code == 0 {
				break
			}
			rest += string(q.code)
		}
		if up := strings.ToUpper(rest); strings.HasPrefix(up, "AM/PM") {
			toks = append(toks, tok{code: "ampm"})
			ampm = true
			i += 4
			continue
		}
		c := unicode.ToLower(p.code)
		if !strings.ContainsRune("ymdhs", c) {
			toks = append(toks, tok{lit: string(p.code)})
			continue
		}
		n := 1
		for i+n < len(parts) && unicode.ToLower(parts[i+n].code) == c {
			n++
		}
		toks = append(toks, tok{code: strings.Repeat(string(c), n)})
		i += n - 1
	}
	var b strings.Builder
	for i, k := range toks {
		switch {
		case k.code == "":
			b.WriteString(k.lit)
		case k.code == "ampm":
			if t.Hour() < 12 {
				b.WriteString("AM")
			} else {
				b.WriteString("PM")
			}
		case k.code[0] == 'y':
			if len(k.code) <= 2 {
				fmt.Fprintf(&b, "%02d", t.Year()%100)
			} else {
				fmt.Fprintf(&b, "%04d", t.Year())
			}
		case k.code[0] == 'm' && minuteContext(toks, i, func(j int) string { return toks[j].code }):
			writeWidth(&b, t.Minute(), len(k.code))
		case k.code[0] == 'm':
			switch len(k.code) {
			case 1, 2:
				writeWidth(&b, int(t.Month()), len(k.code))
			case 3:
				b.WriteString(monthNames[t.Month()-1][:3])
			default:
				b.WriteString(monthNames[t.Month()-1])
			}
		case k.code[0] == 'd':
			switch len(k.code) {
			case 1, 2:
				writeWidth(&b, t.Day(), len(k.code))
			case 3:
				b.WriteString(dayNames[t.Weekday()][:3])
			default:
				b.WriteString(dayNames[t.Weekday()])
			}
		case k.code[0] == 'h':
			h := t.Hour()
			if ampm {
				h = (h+11)%12 + 1
			}
			writeWidth(&b, h, len(k.code))
		case k.code[0] == 's':
			writeWidth(&b, t.Second(), len(k.code))
		}
	}
	return b.String()
}

// minuteContext reports whether the m code at i means minutes: the date code before it is an hour, or the one after
// it is seconds.
func minuteContext[T any](toks []T, i int, code func(j int) string) bool {
	for j := i - 1; j >= 0; j-- {
		if c := code(j); c != "" && c != "ampm" {
			return c[0] == 'h'
		}
	}
	for j := i + 1; j < len(toks); j++ {
		if c := code(j); c != "" && c != "ampm" {
			return c[0] == 's'
		}
	}
	return false
}

func writeWidth(b *strings.Builder, n, width int) {
	if width >= 2 {
		fmt.Fprintf(b, "%02d", n)
	} else {
		fmt.Fprintf(b, "%d", n)
	}
}

// formatExcelNumber writes a number with a number format (see the file comment).
func formatExcelNumber(n float64, layout string) string {
	sections := splitSections(layout)
	section, neg := sections[0], n < 0
	switch {
	case n < 0 && len(sections) >= 2:
		section, neg = sections[1], false
	case n == 0 && len(sections) >= 3:
		section = sections[2]
	}
	abs := math.Abs(n)
	parts := splitLayout(section)
	// The number block runs from the first placeholder over 0 # , . and an exponent.
	start, end := -1, -1
	for i, p := range parts {
		if p.code == '0' || p.code == '#' {
			if start < 0 {
				start = i
			}
			end = i + 1
		} else if start >= 0 && (p.code == ',' || p.code == '.') && end == i {
			end = i + 1
		} else if start >= 0 && (p.code == 'E' || p.code == 'e') && end == i && i+1 < len(parts) && (parts[i+1].code == '+' || parts[i+1].code == '-') {
			j := i + 2
			for j < len(parts) && parts[j].code == '0' {
				j++
			}
			if j > i+2 {
				end = j
			}
		}
	}
	percent := false
	for _, p := range parts {
		if p.code == '%' {
			percent = true
		}
	}
	if percent {
		abs *= 100
	}
	var b strings.Builder
	if neg && abs != 0 {
		b.WriteString("-")
	}
	for i, p := range parts {
		if i == start {
			b.WriteString(numberBlock(abs, parts[start:end]))
		}
		if i >= start && i < end && start >= 0 {
			continue
		}
		if p.code == 0 {
			b.WriteString(p.lit)
		} else {
			b.WriteRune(p.code)
		}
	}
	return b.String()
}

func splitSections(layout string) []string {
	var out []string
	var cur strings.Builder
	inQuote := false
	rs := []rune(layout)
	for i := 0; i < len(rs); i++ {
		c := rs[i]
		switch {
		case c == '"':
			inQuote = !inQuote
		case c == '\\' && i+1 < len(rs):
			cur.WriteRune(c)
			i++
			c = rs[i]
		case c == ';' && !inQuote:
			out = append(out, cur.String())
			cur.Reset()
			continue
		}
		cur.WriteRune(c)
	}
	return append(out, cur.String())
}

// numberBlock writes the digits of a non-negative number for a block of 0 # , . and E+00 codes.
func numberBlock(abs float64, block []layoutPart) string {
	// Trailing commas divide by 1,000 each.
	trailing := 0
	for len(block) > 0 && block[len(block)-1].code == ',' {
		block = block[:len(block)-1]
		trailing++
	}
	var intCodes, fracCodes, expCodes []rune
	expSign := rune(0)
	section := 0 // 0 integer, 1 fraction, 2 exponent
	for i := 0; i < len(block); i++ {
		c := block[i].code
		switch {
		case section < 2 && (c == 'E' || c == 'e'):
			section, expSign = 2, block[i+1].code
			i++
		case section == 0 && c == '.':
			section = 1
		case section == 0:
			intCodes = append(intCodes, c)
		case section == 1 && c != ',':
			fracCodes = append(fracCodes, c)
		case section == 2:
			expCodes = append(expCodes, c)
		}
	}
	// Commas right before the point divide too; a comma between placeholders turns grouping on.
	for len(intCodes) > 0 && intCodes[len(intCodes)-1] == ',' {
		intCodes = intCodes[:len(intCodes)-1]
		trailing++
	}
	grouping := strings.ContainsRune(string(intCodes), ',')
	minInt, intPlaces := 0, 0
	for _, c := range intCodes {
		if c == '0' {
			minInt++
		}
		if c == '0' || c == '#' {
			intPlaces++
		}
	}
	minFrac := 0
	for _, c := range fracCodes {
		if c == '0' {
			minFrac++
		}
	}
	maxFrac := len(fracCodes)
	abs /= math.Pow(1000, float64(trailing))

	exp := 0
	if expSign != 0 {
		if abs != 0 {
			exp = int(math.Floor(math.Log10(abs))) - (max(1, intPlaces) - 1)
			abs /= math.Pow(10, float64(exp))
			if r := roundAway(abs, maxFrac); r >= math.Pow(10, float64(max(1, intPlaces))) {
				abs /= 10
				exp++
			}
		}
	}
	digits := strconv.FormatFloat(roundAway(abs, maxFrac), 'f', maxFrac, 64)
	intDigits, fracDigits, _ := strings.Cut(digits, ".")
	for len(fracDigits) > minFrac && strings.HasSuffix(fracDigits, "0") {
		fracDigits = fracDigits[:len(fracDigits)-1]
	}
	if intDigits == "0" && minInt == 0 {
		intDigits = ""
	}
	for len(intDigits) < minInt {
		intDigits = "0" + intDigits
	}
	if grouping && len(intDigits) > 3 {
		var g strings.Builder
		for i, c := range intDigits {
			if i > 0 && (len(intDigits)-i)%3 == 0 {
				g.WriteRune(',')
			}
			g.WriteRune(c)
		}
		intDigits = g.String()
	}
	out := intDigits
	if fracDigits != "" {
		out += "." + fracDigits
	}
	if expSign != 0 {
		sign := ""
		if exp < 0 {
			sign = "-"
		} else if expSign == '+' {
			sign = "+"
		}
		e := strconv.Itoa(int(math.Abs(float64(exp))))
		for len(e) < len(expCodes) {
			e = "0" + e
		}
		out += "E" + sign + e
	}
	return out
}

// roundAway rounds to d decimals, halves away from zero (the number is not negative here).
func roundAway(x float64, d int) float64 {
	p := math.Pow(10, float64(d))
	if x*p >= 1e15 {
		return x
	}
	return math.Round(x*p) / p
}
