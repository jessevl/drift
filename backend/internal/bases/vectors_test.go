// @file vectors_test.go
// @description Runs shared/base-query-vectors.json through the server's query compiler. The same file runs through the TypeScript evaluator (frontend/src/items/bases/evaluate.test.ts), so offline views and server queries cannot drift apart.
package bases_test

import (
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"

	"drift/internal/bases"
)

type vectorFile struct {
	Doc   json.RawMessage `json:"doc"`
	Today string          `json:"today"`
	Rows  []struct {
		ID    string                     `json:"id"`
		Order string                     `json:"order"`
		Data  map[string]json.RawMessage `json:"data"`
	} `json:"rows"`
	Cases []struct {
		Name   string          `json:"name"`
		Filter *bases.Filter   `json:"filter"`
		Sorts  []bases.Sort    `json:"sorts"`
		Search string          `json:"search"`
		Expect []string        `json:"expect"`
		Raw    json.RawMessage `json:"-"`
	} `json:"cases"`
}

func TestSharedQueryVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../shared/base-query-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v vectorFile
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	w := newWorld(t)
	rec := w.newBase("Vectors.dbase", string(v.Doc))
	w.base = rec
	i := 0
	rep, err := bases.ImportRows(w.s.App, w.base0(), w.user.Id, func() (*bases.ImportRow, error) {
		if i >= len(v.Rows) {
			return nil, io.EOF
		}
		r := v.Rows[i]
		i++
		return &bases.ImportRow{ID: r.ID, Order: r.Order, Data: r.Data}, nil
	}, nil)
	if err != nil || rep.Rows != int64(len(v.Rows)) || rep.Dropped != 0 {
		t.Fatalf("import: %+v %v", rep, err)
	}
	for _, c := range v.Cases {
		req := bases.QueryRequest{Filter: c.Filter, Search: c.Search, Today: v.Today, Limit: 500}
		if c.Sorts != nil {
			sorts := c.Sorts
			req.Sorts = &sorts
		}
		got := names(w.query(req).Rows)
		if want := strings.Join(c.Expect, ","); got != want {
			t.Errorf("%s: got %q, want %q", c.Name, got, want)
		}
	}
}
