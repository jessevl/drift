// @file generate.go
// @description Memory generation for one workspace: run the three generators, score the candidates, and write them to the `memories` collection (new keys inserted, a changed `itemCount` regenerated, unchanged ones kept with their `hiddenBy`, vanished ones removed).
// Used by: the `memories` job (schedule.go), POST /api/memories/refresh.
//
// Everything is deterministic for a given database and clock: candidates come from ordered index queries with explicit
// tie-breaks, and nothing iterates a map in output order. No machine learning and no network.
package memories

import (
	"drift/internal/photoscope"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// candidate is a memory a generator proposes.
type candidate struct {
	Kind, Key, Title, Kicker string
	Start, End               time.Time
	Rules                    Rules
	Count                    int
	Cover                    string
	Score                    float64
	// keep marks a candidate whose stored cover and count are still right (the generator skipped the heavy part).
	keep bool
}

// favourites are the photos any member of the workspace starred, by id with their capture time.
type favourites struct {
	byID  map[string]bool
	times []string // sorted capture times
}

func loadFavourites(app core.App, workspace string) (favourites, error) {
	var rows []struct {
		ID      string `db:"id"`
		TakenAt string `db:"takenAt"`
	}
	err := app.DB().NewQuery(`SELECT DISTINCT i.id AS id, i.takenLocal AS takenAt FROM user_item_state s JOIN items i ON i.id = s.item
		WHERE s.starred = 1 AND i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = '' AND ` + photoscope.Condition("i")).
		Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return favourites{}, fmt.Errorf("load favourites: %w", err)
	}
	f := favourites{byID: map[string]bool{}}
	for _, r := range rows {
		f.byID[r.ID] = true
		f.times = append(f.times, r.TakenAt)
	}
	sort.Strings(f.times)
	return f, nil
}

// inRange counts favourites taken in [from, to).
func (f favourites) inRange(from, to string) int {
	return sort.SearchStrings(f.times, to) - sort.SearchStrings(f.times, from)
}

// score ranks candidates: a recency bonus, the log of the photo count, and the favourite share.
func score(kind string, now, end time.Time, count int, favFraction float64) float64 {
	recency := 3.0 // On this day is about today
	if kind != KindOnThisDay {
		age := math.Max(0, now.Sub(end).Hours()/24)
		recency = 2 * math.Exp(-age/120)
	}
	v := recency + math.Log(float64(max(count, 1))) + math.Min(1, favFraction)
	return math.Round(v*1e6) / 1e6
}

// pickCover chooses the cover deterministically: favourites first, photos with a thumbnail before those without, then
// the one closest to the reference time, then the smallest id.
func pickCover(photos []photo, fav favourites, ref time.Time) string {
	best := -1
	var bestKey [3]int64
	var bestID string
	for i, p := range photos {
		t, ok := parseTime(p.TakenAt)
		if !ok {
			continue
		}
		key := [3]int64{1, 1, int64(math.Abs(float64(t.Sub(ref))))}
		if fav.byID[p.ID] {
			key[0] = 0
		}
		if p.ThumbHash != "" {
			key[1] = 0
		}
		if best < 0 || less(key, bestKey) || (key == bestKey && p.ID < bestID) {
			best, bestKey, bestID = i, key, p.ID
		}
	}
	if best < 0 {
		return ""
	}
	return photos[best].ID
}

func less(a, b [3]int64) bool {
	for i := range a {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

// existing is what the collection already holds for a key.
type existing struct {
	ID         string
	Count      int
	CoverAlive bool
}

func loadExisting(app core.App, workspace string) (map[string]existing, error) {
	var rows []struct {
		ID    string `db:"id"`
		Key   string `db:"key"`
		Count int    `db:"itemCount"`
		Alive int    `db:"alive"`
	}
	err := app.DB().NewQuery(`SELECT m.id AS id, m.key AS key, m.itemCount AS itemCount,
			CASE WHEN i.id IS NULL THEN 0 ELSE 1 END AS alive
		FROM memories m LEFT JOIN items i ON i.id = m.cover AND i.deleted = '' WHERE m.workspace = {:ws}`).
		Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("load memories: %w", err)
	}
	out := make(map[string]existing, len(rows))
	for _, r := range rows {
		out[r.Key] = existing{ID: r.ID, Count: r.Count, CoverAlive: r.Alive == 1}
	}
	return out, nil
}

var generating sync.Map // workspace -> *sync.Mutex

// Generate rebuilds the memories of a workspace as of `now`.
func Generate(app core.App, workspace string, now time.Time) error {
	mu, _ := generating.LoadOrStore(workspace, new(sync.Mutex))
	mu.(*sync.Mutex).Lock()
	defer mu.(*sync.Mutex).Unlock()

	now = now.UTC()
	fav, err := loadFavourites(app, workspace)
	if err != nil {
		return err
	}
	have, err := loadExisting(app, workspace)
	if err != nil {
		return err
	}
	var cands []candidate
	for _, gen := range []func(core.App, string, time.Time, favourites, map[string]existing) ([]candidate, error){onThisDay, trips, highlights} {
		got, err := gen(app, workspace, now, fav, have)
		if err != nil {
			return err
		}
		cands = append(cands, got...)
	}
	sort.SliceStable(cands, func(i, j int) bool { return cands[i].Key < cands[j].Key })

	err = app.RunInTransaction(func(tx core.App) error {
		keys := map[string]bool{}
		for _, c := range cands {
			keys[c.Key] = true
			if ex, ok := have[c.Key]; ok {
				if c.keep || (ex.Count == c.Count && ex.CoverAlive) {
					// Unchanged: keep the row (and who hid it); only the score moves with time.
					if _, err := tx.DB().NewQuery("UPDATE memories SET score = {:s} WHERE id = {:id}").Bind(dbx.Params{"s": c.Score, "id": ex.ID}).Execute(); err != nil {
						return err
					}
					continue
				}
				rec, err := tx.FindRecordById("memories", ex.ID)
				if err != nil {
					return err
				}
				if err := save(tx, rec, workspace, c); err != nil {
					return err
				}
				continue
			}
			col, err := tx.FindCollectionByNameOrId("memories")
			if err != nil {
				return err
			}
			if err := save(tx, core.NewRecord(col), workspace, c); err != nil {
				return err
			}
		}
		for key, ex := range have {
			if !keys[key] {
				if _, err := tx.DB().NewQuery("DELETE FROM memories WHERE id = {:id}").Bind(dbx.Params{"id": ex.ID}).Execute(); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("write memories of %s: %w", workspace, err)
	}
	bumpRevision(workspace)
	return nil
}

func save(app core.App, rec *core.Record, workspace string, c candidate) error {
	rec.Set("workspace", workspace)
	rec.Set("kind", c.Kind)
	rec.Set("key", c.Key)
	rec.Set("title", c.Title)
	rec.Set("kicker", c.Kicker)
	rec.Set("startAt", dbTime(c.Start))
	rec.Set("endAt", dbTime(c.End))
	rec.Set("rules", c.Rules)
	rec.Set("cover", c.Cover)
	rec.Set("itemCount", c.Count)
	rec.Set("score", c.Score)
	if rec.IsNew() {
		rec.Set("hiddenBy", []string{})
	}
	return app.Save(rec)
}

// monthYear is "May 2026".
func monthYear(t time.Time) string { return t.Format("January 2006") }

// mmdd is the "MM-DD" of a time, as idx_items_media_md_local keys it.
func mmdd(t time.Time) string { return t.Format("01-02") }

func startOfDay(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

func joinNonEmpty(sep string, parts ...string) string {
	var out []string
	for _, p := range parts {
		if p != "" {
			out = append(out, p)
		}
	}
	return strings.Join(out, sep)
}
