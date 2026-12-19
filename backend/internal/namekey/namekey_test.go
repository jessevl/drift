// @file namekey_test.go
// @description Tests the name key: ß, the Turkish dotted İ, Greek sigma, composed against decomposed accents, and the SQL function.
package namekey_test

import (
	"database/sql"
	"testing"

	_ "modernc.org/sqlite"

	"drift/internal/namekey"
)

func TestKeyTreatsTheseAsTheSameName(t *testing.T) {
	same := [][2]string{
		{"Straße", "STRASSE"},
		{"İstanbul", "i̇stanbul"},
		{"ΟΔΟΣ", "οδος"},
		{"οδος", "οδοσ"},
		{"café", "café"},
		{"CAFÉ", "café"},
		{"Report.PDF", "report.pdf"},
	}
	for _, c := range same {
		if namekey.Key(c[0]) != namekey.Key(c[1]) {
			t.Errorf("%q and %q should share a key: %q vs %q", c[0], c[1], namekey.Key(c[0]), namekey.Key(c[1]))
		}
	}
}

func TestKeyKeepsDifferentNamesApart(t *testing.T) {
	for _, c := range [][2]string{{"istanbul", "İstanbul"}, {"cafe", "café"}, {"a b", "ab"}, {"Straße", "Strase"}} {
		if namekey.Key(c[0]) == namekey.Key(c[1]) {
			t.Errorf("%q and %q must not share a key", c[0], c[1])
		}
	}
}

func TestSQLFunctionMatchesKey(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var got string
	if err := db.QueryRow("SELECT "+namekey.SQLFunc+"(?)", "Straße").Scan(&got); err != nil {
		t.Fatal(err)
	}
	if got != "strasse" {
		t.Errorf("got %q", got)
	}
}

func TestNaturalOrdersNumbersAsNumbers(t *testing.T) {
	ordered := []string{"f1.txt", "F2.txt", "f10.txt", "f100.txt", "g1.txt", "IMG_0009.jpg", "img_10.jpg", "img_0011.jpg"}
	for i := 1; i < len(ordered); i++ {
		if !(namekey.Natural(ordered[i-1]) < namekey.Natural(ordered[i])) {
			t.Errorf("%q should sort before %q", ordered[i-1], ordered[i])
		}
	}
	if namekey.Natural("Report") != namekey.Natural("REPORT") {
		t.Error("case must not matter")
	}
}
