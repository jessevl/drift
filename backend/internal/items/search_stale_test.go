// @file search_stale_test.go
// @description Trashing, restoring, purging and emptying the trash tell internal/compass the workspace (SearchStale), after the change is committed, so search by meaning and by picture drops or brings back the items at once.
package items

import (
	"testing"

	"drift/internal/types"
)

func TestTrashRestoreAndPurgeMarkSearchStale(t *testing.T) {
	w := newWorld(t)
	var told []string
	prev := SearchStale
	SearchStale = func(ws string) { told = append(told, ws) }
	t.Cleanup(func() { SearchStale = prev })
	a := w.add("", "a.dpage", types.TypePage)
	b := w.add("", "b.dpage", types.TypePage)
	steps := []struct {
		name string
		run  func() error
	}{
		{"trash", func() error { _, err := SoftDelete(w.app, a.Id); return err }},
		{"restore", func() error { _, err := Restore(w.app, a.Id); return err }},
		{"trash again", func() error { _, err := SoftDelete(w.app, a.Id); return err }},
		{"purge", func() error { return PurgeRoot(w.app, a.Id) }},
		{"trash another", func() error { _, err := SoftDelete(w.app, b.Id); return err }},
		{"empty the trash", func() error { _, err := EmptyTrash(w.app, w.ws.Id); return err }},
	}
	for i, s := range steps {
		if err := s.run(); err != nil {
			t.Fatalf("%s: %v", s.name, err)
		}
		if len(told) != i+1 || told[i] != w.ws.Id {
			t.Fatalf("after %s: told %v", s.name, told)
		}
	}
	// A purge that finds nothing tells nobody.
	if _, err := EmptyTrash(w.app, w.ws.Id); err != nil || len(told) != len(steps) {
		t.Fatalf("empty trash with nothing in it: %v, told %v", err, told)
	}
}
