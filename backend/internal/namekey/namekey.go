// @file namekey.go
// @description The comparison key of an item name: NFC, Unicode full case folding, NFC again. Two names are the same name in a folder when their keys are equal.
// Used by: migrations (035e), internal/items (name conflicts), internal/webdav (path lookups), internal/server.
//
// SQLite's NOCASE folds ASCII letters only, so "Straße" and "STRASSE", or a composed and a decomposed "é", would have been
// two names. The key is stored in items.nameKey (written by triggers that call the SQL function drift_namekey, which this
// package registers on every connection of the sqlite driver) and carries the unique per-folder index.
package namekey

import (
	"database/sql/driver"
	"fmt"
	"strings"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
	"modernc.org/sqlite"
)

// SQLFunc is the name of the scalar SQL function that returns Key.
const SQLFunc = "drift_namekey"

// SortFunc is the SQL function that gives the natural sort key of a name (see Natural).
const SortFunc = "drift_namesort"

// Key folds a name for comparison. Folding is locale independent: a Turkish dotted İ folds to "i" plus a combining dot,
// the final sigma ς folds to σ, and ß folds to "ss".
func Key(name string) string {
	return norm.NFC.String(cases.Fold().String(norm.NFC.String(name)))
}

// digitWidth is the width every run of digits is padded to in a sort key, so that 9 sorts before 10 and f2 before f10.
const digitWidth = 20

// Natural is the sort key of a name in a listing: the folded name (as Key) with every run of ASCII digits read as a number,
// so f2 lists before f10 and case does not matter. Compared byte by byte it orders names as a person expects. The client
// builds the same key (frontend/src/items/sort.ts), so rows merged from the server and the local store stay in one order.
func Natural(name string) string {
	k := Key(name)
	var b strings.Builder
	for i := 0; i < len(k); {
		if k[i] < '0' || k[i] > '9' {
			b.WriteByte(k[i])
			i++
			continue
		}
		j := i
		for j < len(k) && k[j] >= '0' && k[j] <= '9' {
			j++
		}
		run := strings.TrimLeft(k[i:j], "0")
		for n := len(run); n < digitWidth; n++ {
			b.WriteByte('0')
		}
		b.WriteString(run)
		i = j
	}
	return b.String()
}

func init() {
	sqlite.MustRegisterDeterministicScalarFunction(SortFunc, 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		switch v := args[0].(type) {
		case string:
			return Natural(v), nil
		case []byte:
			return Natural(string(v)), nil
		case nil:
			return "", nil
		}
		return nil, fmt.Errorf("%s: unsupported argument %T", SortFunc, args[0])
	})

	// Registered once per process, before the first database connection is opened (package initialization).
	sqlite.MustRegisterDeterministicScalarFunction(SQLFunc, 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		switch v := args[0].(type) {
		case string:
			return Key(v), nil
		case []byte:
			return Key(string(v)), nil
		case nil:
			return "", nil
		}
		return nil, fmt.Errorf("%s: unsupported argument %T", SQLFunc, args[0])
	})
}
