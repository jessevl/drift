// @file thin_test.go
// @description Tests the pure thinning function with table cases and a fake clock, and the nightly job on 10,000 snapshots within its time budget.
package doclog_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/doclog"
)

var now = time.Date(2026, 6, 15, 12, 30, 0, 0, time.UTC)

func snaps(kind string, times ...time.Time) []doclog.Snap {
	out := make([]doclog.Snap, len(times))
	for i, t := range times {
		out[i] = doclog.Snap{ID: fmt.Sprintf("s%04d", i), Created: t, Kind: kind}
	}
	return out
}

func every(from time.Time, step time.Duration, n int) []time.Time {
	out := make([]time.Time, n)
	for i := range out {
		out[i] = from.Add(time.Duration(i) * step)
	}
	return out
}

func count(m map[string]bool) int { return len(m) }

func TestKeepTable(t *testing.T) {
	p := doclog.DefaultPolicy(365)
	cases := []struct {
		name  string
		snaps []doclog.Snap
		want  func(t *testing.T, in []doclog.Snap, got map[string]bool)
	}{
		{"empty", nil, func(t *testing.T, _ []doclog.Snap, got map[string]bool) {
			if count(got) != 0 {
				t.Fatal("empty in, empty out")
			}
		}},
		{"three or fewer are all kept", snaps("auto", now.AddDate(-1, 0, 0), now.AddDate(0, -3, 0), now.Add(-time.Hour)), func(t *testing.T, in []doclog.Snap, got map[string]bool) {
			if count(got) != 3 {
				t.Fatalf("kept %d", count(got))
			}
		}},
		{"burst of 200 in one minute thins to first and last", snaps("auto", every(now.AddDate(0, 0, -20).Truncate(time.Hour), 300*time.Millisecond, 200)...), func(t *testing.T, in []doclog.Snap, got map[string]bool) {
			// Same day, same hour: the newest of the day bucket, plus the first of the page. Nothing else.
			if count(got) != 2 || !got[in[0].ID] || !got[in[199].ID] {
				t.Fatalf("kept %d, want first and last only", count(got))
			}
		}},
		{"everything from the last 24 hours is kept", snaps("auto", every(now.Add(-23*time.Hour), 5*time.Minute, 200)...), func(t *testing.T, in []doclog.Snap, got map[string]bool) {
			if count(got) != 200 {
				t.Fatalf("kept %d of 200", count(got))
			}
		}},
		{"hourly for the previous week", snaps("auto", every(now.Add(-3*24*time.Hour).Truncate(time.Hour), 10*time.Minute, 36)...), func(t *testing.T, in []doclog.Snap, got map[string]bool) {
			// 36 snapshots every 10 minutes = 6 hours, six per hour: one per clock hour plus the first and the last (the last is in an hour already kept).
			if count(got) < 6 || count(got) > 7 {
				t.Fatalf("kept %d, want about one per hour", count(got))
			}
		}},
		{"steady daily for a year keeps a daily month, weekly after, and nothing past the cap", snaps("auto", every(now.AddDate(-2, 0, 0), 24*time.Hour, 730)...), func(t *testing.T, in []doclog.Snap, got map[string]bool) {
			var recent, week, old int
			for _, s := range in {
				if !got[s.ID] {
					continue
				}
				age := now.Sub(s.Created)
				switch {
				case age < 30*24*time.Hour:
					recent++
				case age < 365*24*time.Hour:
					week++
				default:
					old++
				}
			}
			if recent < 29 || recent > 31 {
				t.Errorf("daily tier kept %d", recent)
			}
			if week < 47 || week > 53 {
				t.Errorf("weekly tier kept %d", week)
			}
			if old != 1 { // only the page's first snapshot survives the cap
				t.Errorf("past the cap kept %d, want only the first", old)
			}
		}},
		{"all named are all kept", snaps("named", every(now.AddDate(-2, 0, 0), 24*time.Hour, 400)...), func(t *testing.T, in []doclog.Snap, got map[string]bool) {
			if count(got) != 400 {
				t.Fatalf("kept %d of 400 named", count(got))
			}
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) { c.want(t, c.snaps, doclog.Keep(c.snaps, now, p)) })
	}
}

func TestKeepNeverDropsFirstLatestNamedOrYoungRestorePoints(t *testing.T) {
	var in []doclog.Snap
	for i, at := range every(now.AddDate(-1, -6, 0), 12*time.Hour, 900) {
		kind := "auto"
		if i%97 == 0 {
			kind = "named"
		}
		in = append(in, doclog.Snap{ID: fmt.Sprintf("s%04d", i), Created: at, Kind: kind})
	}
	young := doclog.Snap{ID: "rp-young", Created: now.AddDate(0, 0, -20).Add(7 * time.Minute), Kind: "restore-point"}
	old := doclog.Snap{ID: "rp-old", Created: now.AddDate(0, 0, -40).Add(7 * time.Minute), Kind: "restore-point"}
	in = append(in, young, old)
	got := doclog.Keep(in, now, doclog.DefaultPolicy(365))
	if !got[young.ID] {
		t.Error("a restore point under 30 days old must stay")
	}
	if !got[in[0].ID] {
		t.Error("the first snapshot must stay")
	}
	newest := in[0]
	for _, s := range in {
		if s.Created.After(newest.Created) {
			newest = s
		}
		if s.Kind == "named" && !got[s.ID] {
			t.Errorf("named %s dropped", s.ID)
		}
	}
	if !got[newest.ID] {
		t.Error("the latest snapshot must stay")
	}
	// Idempotent: thinning the survivors again removes nothing.
	var survivors []doclog.Snap
	for _, s := range in {
		if got[s.ID] {
			survivors = append(survivors, s)
		}
	}
	again := doclog.Keep(survivors, now, doclog.DefaultPolicy(365))
	if len(again) != len(survivors) {
		t.Errorf("second pass dropped %d more", len(survivors)-len(again))
	}
}

func TestKeepKeepAllDisablesTheCap(t *testing.T) {
	in := snaps("auto", every(now.AddDate(-3, 0, 0), 24*time.Hour, 1000)...)
	capped, uncapped := doclog.Keep(in, now, doclog.DefaultPolicy(365)), doclog.Keep(in, now, doclog.DefaultPolicy(0))
	if len(uncapped) <= len(capped) {
		t.Fatalf("no cap should keep more weekly snapshots: %d vs %d", len(uncapped), len(capped))
	}
}

func TestKeepDaysFollowTheLocalClockAcrossDST(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Skip("no tzdata")
	}
	// Two snapshots 23 hours apart on the spring-forward day (2026-03-08) are on different local days in New York.
	at := time.Date(2026, 3, 8, 0, 30, 0, 0, ny)
	clock := time.Date(2026, 4, 20, 12, 0, 0, 0, time.UTC)
	in := snaps("auto", at.Add(-90*24*time.Hour), at, at.Add(23*time.Hour), at.Add(23*time.Hour+10*time.Minute), clock.Add(-time.Hour))
	p := doclog.DefaultPolicy(0)
	p.Loc = ny
	got := doclog.Keep(in, clock, p)
	if !got[in[2].ID] && !got[in[3].ID] {
		t.Fatal("a snapshot of the second local day must survive")
	}
	if !got[in[1].ID] {
		t.Fatal("the snapshot of the first local day must survive")
	}
}

func TestThinningTenThousandSnapshotsStaysWithinItsBudget(t *testing.T) {
	w := newWorld(t)
	w.clock = now
	blob, err := w.store.Ingest(t.Context(), w.ws.Id, strings.NewReader("x"), doclog.Mime)
	if err != nil {
		t.Fatal(err)
	}
	const pages, each = 100, 100
	total := 0
	var pageRecs []*core.Record
	for p := 0; p < pages; p++ {
		pageRecs = append(pageRecs, w.page(fmt.Sprintf("Page %03d", p)))
	}
	err = w.app.RunInTransaction(func(tx core.App) error {
		for p, item := range pageRecs {
			for i := 0; i < each; i++ {
				at := now.Add(-time.Duration(i) * 6 * time.Hour)
				_, err := tx.DB().NewQuery(`INSERT INTO doc_versions (id, created, item, blob, hash, size, kind, label, editors, blocks, textLen)
					VALUES ({:id}, {:c}, {:item}, {:blob}, {:h}, 1, 'auto', '', '[]', 1, 1)`).
					Bind(dbx.Params{"id": fmt.Sprintf("v%05d%05d", p, i), "c": at.UTC().Format("2006-01-02 15:04:05.000Z"), "item": item.Id, "blob": blob.ID, "h": fmt.Sprint(p, i)}).Execute()
				if err != nil {
					return err
				}
				total++
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	began := time.Now()
	res, err := w.tr.Thin(t.Context(), now)
	if err != nil {
		t.Fatal(err)
	}
	if took := time.Since(began); took > 30*time.Second {
		t.Errorf("thinning %d snapshots took %s", total, took)
	}
	var left int
	if err := w.app.DB().NewQuery(`SELECT COUNT(*) FROM doc_versions`).Row(&left); err != nil {
		t.Fatal(err)
	}
	if res.Items != pages || res.Removed == 0 || left+res.Removed != total {
		t.Errorf("thinned %+v, %d left of %d", res, left, total)
	}
	if again, _ := w.tr.Thin(t.Context(), now); again.Removed != 0 {
		t.Errorf("a second run removed %d more", again.Removed)
	}
}
