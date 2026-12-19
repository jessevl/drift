// @file sqlite_test.go
// @description Tests the startup SQLite capability check, including its rollback and its failure message.
package items

import (
	"strings"
	"testing"

	"drift/internal/testutil"
)

func TestCheckSQLitePasses(t *testing.T) {
	app := testutil.NewApp(t)
	if err := CheckSQLite(app); err != nil {
		t.Fatalf("this build must support unicode61 and trigram: %v", err)
	}

	// The probe table must not survive.
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_temp_master WHERE name LIKE 'drift_fts_probe%'").Row(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("%d probe tables left behind", n)
	}
}

func TestCheckSQLiteReportsAnUnsupportedTokenizer(t *testing.T) {
	app := testutil.NewApp(t)
	err := probeTokenizer(app, "no_such_tokenizer")
	if err == nil {
		t.Fatal("expected an error for an unknown tokenizer")
	}
	// The error format used by CheckSQLite names the tokenizer so the operator knows what is missing.
	if wrapped := probeError("no_such_tokenizer", err); !strings.Contains(wrapped.Error(), `"no_such_tokenizer"`) {
		t.Fatalf("unhelpful message: %v", wrapped)
	}
}
