// @file sqlite.go
// @description Startup check that the SQLite build supports the FTS5 tokenizers the schema relies on.
// Used by: internal/server (called when serving starts).
package items

import (
	"errors"
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// errRollback aborts the probe transaction so nothing is ever persisted.
var errRollback = errors.New("rollback probe")

// CheckSQLite verifies that FTS5 with the unicode61 and trigram tokenizers works, by creating a temporary
// table inside a transaction that is always rolled back. Search as you type depends on trigram (SQLite 3.34+).
func CheckSQLite(app core.App) error {
	for _, tokenizer := range []string{"unicode61", "trigram"} {
		if err := probeTokenizer(app, tokenizer); err != nil {
			return probeError(tokenizer, err)
		}
	}
	return nil
}

// probeError wraps a probe failure with what the operator needs to know.
func probeError(tokenizer string, err error) error {
	return fmt.Errorf("this SQLite build cannot create an FTS5 table with the %q tokenizer, which Drift's search needs: %w", tokenizer, err)
}

func probeTokenizer(app core.App, tokenizer string) error {
	err := app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery(
			"CREATE VIRTUAL TABLE temp.drift_fts_probe USING fts5(x, tokenize='" + tokenizer + "')",
		).Execute(); err != nil {
			return err
		}
		return errRollback
	})
	if errors.Is(err, errRollback) {
		return nil
	}
	return err
}
