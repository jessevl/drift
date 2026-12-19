// @file bases.go
// @description The base seeder: creates N `.dbase` items in a workspace's Bases folder and fills each with M generated rows of 12 mixed fields (for `seed-drive --bases N --base-rows M`, the benchmarks and the end-to-end scale test).
// Used by: SeedDrive (drive.go) and the benchmarks (internal/bench).
//
// Rows go through bases.ImportRows, so counters, search text, auto numbers and clocks are exactly what the hooks would
// write, and the load is chunked into short transactions. Content is deterministic for a given seed.
package seed

import (
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/types"
)

// BenchBaseName is the name prefix of seeded bases.
const BenchBaseName = "Seeded base"

// Field ids of the seeded schema, for the benchmarks.
const (
	BenchFieldName   = "f_name"
	BenchFieldNotes  = "f_notes"
	BenchFieldQty    = "f_qty"
	BenchFieldPrice  = "f_price"
	BenchFieldStatus = "f_status"
	BenchFieldKind   = "f_kind"
	BenchFieldTags   = "f_tags"
	BenchFieldDue    = "f_due"
	BenchFieldDone   = "f_done"
	BenchFieldRating = "f_rating"
	BenchFieldURL    = "f_url"
	BenchFieldEmail  = "f_email"
)

const benchBaseDoc = `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_notes","f_qty","f_price","f_status","f_kind","f_tags","f_due","f_done","f_rating","f_url","f_email"],
"fields":{
"f_name":{"id":"f_name","name":"Name","type":"text","config":{}},
"f_notes":{"id":"f_notes","name":"Notes","type":"longText","config":{}},
"f_qty":{"id":"f_qty","name":"Quantity","type":"number","config":{}},
"f_price":{"id":"f_price","name":"Price","type":"number","config":{"format":"currency","currency":"USD"}},
"f_status":{"id":"f_status","name":"Status","type":"status","config":{"options":[{"id":"s_todo","name":"To do","group":"todo"},{"id":"s_doing","name":"In progress","group":"doing"},{"id":"s_done","name":"Done","group":"done"}]}},
"f_kind":{"id":"f_kind","name":"Kind","type":"select","config":{"options":[{"id":"k_a","name":"Alpha"},{"id":"k_b","name":"Beta"},{"id":"k_c","name":"Gamma"},{"id":"k_d","name":"Delta"},{"id":"k_e","name":"Epsilon"}]}},
"f_tags":{"id":"f_tags","name":"Tags","type":"multiSelect","config":{"options":[{"id":"t_red","name":"Red"},{"id":"t_green","name":"Green"},{"id":"t_blue","name":"Blue"},{"id":"t_gold","name":"Gold"}]}},
"f_due":{"id":"f_due","name":"Due","type":"date","config":{}},
"f_done":{"id":"f_done","name":"Done","type":"checkbox","config":{}},
"f_rating":{"id":"f_rating","name":"Rating","type":"rating","config":{"max":5}},
"f_url":{"id":"f_url","name":"Link","type":"url","config":{}},
"f_email":{"id":"f_email","name":"Email","type":"email","config":{}}
},
"views":{"v_grid":{"id":"v_grid","name":"Grid","type":"grid","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{}}},"viewOrder":["v_grid"],"autoSeq":1}`

// SeedBases creates count bases of rows rows each in the workspace's Bases folder and returns their ids.
func SeedBases(app core.App, workspace string, count, rows int, seed int64, logf func(format string, args ...any)) ([]string, error) {
	if logf == nil {
		logf = func(string, ...any) {}
	}
	var folder, owner string
	if err := app.DB().NewQuery("SELECT id, createdBy FROM items WHERE workspace = {:ws} AND system = 'bases' AND deleted = ''").Bind(dbx.Params{"ws": workspace}).Row(&folder, &owner); err != nil {
		return nil, fmt.Errorf("find the Bases folder of %s (run the migrations first): %w", workspace, err)
	}
	col, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return nil, err
	}
	var ids []string
	for n := 1; n <= count; n++ {
		started := time.Now()
		rec := core.NewRecord(col)
		rec.Set("workspace", workspace)
		rec.Set("parent", folder)
		rec.Set("name", fmt.Sprintf("%s %d.dbase", BenchBaseName, n))
		rec.Set("type", types.TypeBase)
		rec.Set("doc", benchBaseDoc)
		rec.Set("createdBy", owner)
		rec.Set("updatedBy", owner)
		if err := app.Save(rec); err != nil {
			return ids, fmt.Errorf("create base %d: %w", n, err)
		}
		b, err := bases.LoadBase(app.DB(), rec.Id)
		if err != nil {
			return ids, err
		}
		rep, err := bases.ImportRows(app, b, owner, benchRows(rows, seed+int64(n)), func(done int64) {
			if done%20_000 == 0 {
				logf("base %d: %d of %d rows", n, done, rows)
			}
		})
		if err != nil {
			return ids, fmt.Errorf("fill base %d: %w", n, err)
		}
		logf("base %d: %d rows in %s", n, rep.Rows, time.Since(started).Round(time.Millisecond))
		ids = append(ids, rec.Id)
	}
	if _, err := app.DB().NewQuery("ANALYZE base_rows").Execute(); err != nil {
		return ids, err
	}
	// The Bases folder's counters were kept by the hooks and the row writes; nothing to recount.
	return ids, nil
}

var benchWords = []string{"alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike", "november", "oscar", "papa", "quebec", "romeo", "sierra", "tango"}

// benchRows generates rows lazily, so memory stays flat for any count.
func benchRows(n int, seed int64) func() (*bases.ImportRow, error) {
	rng := rand.New(rand.NewSource(seed))
	i := 0
	enc := func(v any) json.RawMessage {
		b, _ := json.Marshal(v)
		return b
	}
	return func() (*bases.ImportRow, error) {
		if i >= n {
			return nil, io.EOF
		}
		i++
		w := func() string { return benchWords[rng.Intn(len(benchWords))] }
		data := map[string]json.RawMessage{
			BenchFieldName:   enc(fmt.Sprintf("%s %s %d", w(), w(), i)),
			BenchFieldNotes:  enc(fmt.Sprintf("%s %s %s %s %s", w(), w(), w(), w(), w())),
			BenchFieldQty:    enc(rng.Intn(1000)),
			BenchFieldPrice:  enc(float64(rng.Intn(100000)) / 100),
			BenchFieldStatus: enc([]string{"s_todo", "s_doing", "s_done"}[rng.Intn(3)]),
			BenchFieldKind:   enc([]string{"k_a", "k_b", "k_c", "k_d", "k_e"}[rng.Intn(5)]),
			BenchFieldDue:    enc(fmt.Sprintf("%d-%02d-%02d", 2025+rng.Intn(3), 1+rng.Intn(12), 1+rng.Intn(28))),
			BenchFieldDone:   enc(rng.Intn(4) == 0),
			BenchFieldRating: enc(1 + rng.Intn(5)),
		}
		if rng.Intn(3) > 0 {
			tags := []string{}
			for _, t := range []string{"t_red", "t_green", "t_blue", "t_gold"} {
				if rng.Intn(3) == 0 {
					tags = append(tags, t)
				}
			}
			data[BenchFieldTags] = enc(tags)
		}
		if rng.Intn(2) == 0 {
			data[BenchFieldURL] = enc("https://example.com/" + w() + fmt.Sprint(i))
			data[BenchFieldEmail] = enc(w() + fmt.Sprint(i) + "@example.com")
		}
		return &bases.ImportRow{Data: data}, nil
	}
}
