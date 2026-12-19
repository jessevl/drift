// @file order.go
// @description Fractional index keys for row order: base62 strings in ASCII order, so a row inserted between two others writes only itself.
// Used by: batch (appended rows), package import, the sync client's TypeScript mirror (frontend/src/features/bases/lib/order.ts).
package bases

import "strings"

// orderDigits are in ASCII order, so a plain byte comparison (SQLite's default collation) sorts keys correctly.
const orderDigits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

const orderBase = len(orderDigits)

// MaxOrderLen is the key length at which a rebalance should renumber the rows.
const MaxOrderLen = 40

// orderWidth is the length of the keys appended rows get: a base-62 counter that carries, so 5,000 appends still make
// six-character keys. Keys made by inserting between rows are longer and are rebalanced when they pass MaxOrderLen.
const orderWidth = 6

func digitIndex(c byte) int { return strings.IndexByte(orderDigits, c) }

// orderBetween returns a key strictly between a and b. An empty a means "before everything", an empty b "after
// everything". It returns "" when there is no room (b is a followed by zeros), and the caller renumbers the rows. It
// panics when a >= b (both non-empty), which the callers rule out.
func orderBetween(a, b string) string {
	if b != "" && a >= b {
		panic("bases: orderBetween needs a < b")
	}
	var out []byte
	for i := 0; i < 4*MaxOrderLen; i++ {
		lo := 0
		if i < len(a) {
			lo = digitIndex(a[i])
		}
		hi := orderBase
		if b != "" && i < len(b) {
			hi = digitIndex(b[i])
		}
		if b != "" && i >= len(b) {
			hi = 0
		}
		if lo+1 < hi {
			out = append(out, orderDigits[(lo+hi)/2])
			return string(out)
		}
		// No room at this digit: keep a's digit and go deeper, where b no longer bounds us once we are below it.
		out = append(out, orderDigits[lo])
		if hi == lo+1 && b != "" {
			b = "" // the next digits only have to exceed a's remainder
		}
	}
	return ""
}

// orderAfter returns a key after a (and after every key that starts with a).
func orderAfter(a string) string {
	if a == "" {
		return "V00000"
	}
	if len(a) < orderWidth { // a short key: step its last digit
		last := digitIndex(a[len(a)-1])
		if last < orderBase-1 {
			return a[:len(a)-1] + string(orderDigits[last+1])
		}
		return a + "1"
	}
	// Increment the first orderWidth digits as a number; anything after them sorts below the result.
	buf := []byte(a[:orderWidth])
	for i := orderWidth - 1; i >= 0; i-- {
		if d := digitIndex(buf[i]); d < orderBase-1 {
			buf[i] = orderDigits[d+1]
			return string(buf)
		}
		buf[i] = orderDigits[0]
	}
	return a + "V" // the six digits were all "z": go one digit deeper
}

// orderSeries returns n increasing keys after `after`: `after` plus a fixed-width counter and a closing "V", so keys
// stay short and sort in order even for 100,000 rows.
func orderSeries(after string, n int) []string {
	width := 1
	for capacity := orderBase; capacity < n+1; capacity *= orderBase {
		width++
	}
	out := make([]string, 0, n)
	buf := make([]byte, width)
	for i := 0; i < n; i++ {
		v := i + 1
		for j := width - 1; j >= 0; j-- {
			buf[j] = orderDigits[v%orderBase]
			v /= orderBase
		}
		out = append(out, after+string(buf)+"V") // never ends in "0", which has no room before it
	}
	return out
}
