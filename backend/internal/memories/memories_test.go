// @file memories_test.go
// @description The generators on seeded fixtures (the same day in several years, a trip across two countries, a year with no home, a month of 39 versus 40 photos, screenshots, near-duplicates, videos), determinism, regeneration with hidden memories, and the debounce.
package memories_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/memories"
	"drift/internal/testutil"
)

// now is the clock of every test: a Tuesday in October 2026.
var now = time.Date(2026, 10, 13, 12, 0, 0, 0, time.UTC)

type world struct {
	t    *testing.T
	app  core.App
	user *core.Record
	ws   *core.Record
	n    int
}

func newWorld(t *testing.T) *world {
	t.Helper()
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	return &world{t: t, app: app, user: user, ws: testutil.CreateWorkspace(t, app, user, "Team")}
}

type opts struct {
	lat, lon   float64
	hash       string
	video      bool
	screenshot bool
}

// add creates a photo taken at the time.
func (w *world) add(taken string, o opts) string {
	w.t.Helper()
	w.n++
	item := testutil.CreateItem(w.t, w.app, w.ws, "", fmt.Sprintf("p%05d.jpg", w.n), "file")
	mime := "image/jpeg"
	if o.video {
		mime = "video/mp4"
	}
	meta := "{}"
	if o.screenshot {
		meta = `{"screenshot":1}`
	}
	hash := o.hash
	if hash == "" {
		hash = fmt.Sprintf("hash%05d", w.n)
	}
	_, err := w.app.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = {:t}, lat = {:lat}, lon = {:lon}, thumbHash = {:h}, meta = {:meta} WHERE id = {:id}").
		Bind(dbx.Params{"m": mime, "t": taken, "lat": o.lat, "lon": o.lon, "h": hash, "meta": meta, "id": item.Id}).Execute()
	if err != nil {
		w.t.Fatal(err)
	}
	return item.Id
}

func at(day string, hour int) string { return fmt.Sprintf("%s %02d:00:00.000Z", day, hour) }

func (w *world) generate() {
	w.t.Helper()
	if err := memories.Generate(w.app, w.ws.Id, now); err != nil {
		w.t.Fatal(err)
	}
}

type mem struct {
	ID     string `db:"id"`
	Kind   string `db:"kind"`
	Key    string `db:"key"`
	Kicker string `db:"kicker"`
	Title  string `db:"title"`
	Cover  string `db:"cover"`
	Count  int    `db:"itemCount"`
	Hidden string `db:"hidden"`
}

func (w *world) all() []mem {
	w.t.Helper()
	var rows []mem
	err := w.app.DB().NewQuery(`SELECT id, kind, key, kicker, title, cover, itemCount, COALESCE(hiddenBy, '') AS hidden
		FROM memories WHERE workspace = {:ws} ORDER BY key`).Bind(dbx.Params{"ws": w.ws.Id}).All(&rows)
	if err != nil {
		w.t.Fatal(err)
	}
	return rows
}

func (w *world) ofKind(kind string) []mem {
	var out []mem
	for _, m := range w.all() {
		if m.Kind == kind {
			out = append(out, m)
		}
	}
	return out
}

func TestOnThisDayOneMemoryPerYearWithThreePhotos(t *testing.T) {
	w := newWorld(t)
	for _, y := range []int{2025, 2023, 2022, 2021} {
		for i := 0; i < 3; i++ {
			w.add(at(fmt.Sprintf("%d-10-13", y), 9+i), opts{})
		}
	}
	// 2024: two photos on the day and one the day after is three in the window; ±1 day counts.
	w.add(at("2024-10-12", 9), opts{})
	w.add(at("2024-10-13", 9), opts{})
	w.add(at("2024-10-14", 9), opts{})
	// 2020: only two photos, too few. This year's photos are not "earlier years". Screenshots do not count.
	w.add(at("2020-10-13", 9), opts{})
	w.add(at("2020-10-13", 10), opts{})
	w.add(at("2020-10-13", 11), opts{screenshot: true})
	for i := 0; i < 4; i++ {
		w.add(at("2026-10-13", 8+i), opts{})
	}
	w.generate()

	// Cards are made for the day before and after as well (other zones); this test looks at the 13th.
	var got []mem
	var keys []string
	for _, m := range w.ofKind(memories.KindOnThisDay) {
		if strings.HasSuffix(m.Key, "-10-13") {
			got = append(got, m)
			keys = append(keys, m.Key)
		}
	}
	want := []string{"on-this-day:2023-10-13", "on-this-day:2024-10-13", "on-this-day:2025-10-13"}
	if strings.Join(keys, ",") != strings.Join(want, ",") {
		t.Fatalf("keys = %v, want %v (three most recent years with three photos)", keys, want)
	}
	for _, m := range got {
		if m.Count != 3 || m.Kicker != "On this day" || m.Cover == "" {
			t.Errorf("%+v", m)
		}
	}
	if got[2].Title != "13 October 2025" {
		t.Errorf("title = %q", got[2].Title)
	}
}

func TestOnThisDayWindowAcrossNewYear(t *testing.T) {
	w := newWorld(t)
	for _, d := range []string{"2024-12-31", "2025-01-01", "2025-01-02"} {
		w.add(at(d, 10), opts{})
	}
	if err := memories.Generate(w.app, w.ws.Id, time.Date(2026, 1, 1, 9, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	var got []mem
	for _, m := range w.ofKind(memories.KindOnThisDay) {
		if strings.HasSuffix(m.Key, "-01-01") {
			got = append(got, m)
		}
	}
	if len(got) != 1 || got[0].Key != "on-this-day:2025-01-01" || got[0].Count != 3 {
		t.Errorf("%+v", got)
	}
}

// home photos: 25 around Amsterdam in the last year.
func (w *world) home() {
	for i := 0; i < 25; i++ {
		w.add(at(fmt.Sprintf("2026-%02d-%02d", 1+i%8, 1+i), 10), opts{lat: 52.37 + float64(i%5)*0.01, lon: 4.90})
	}
}

func TestTripAcrossTwoCountries(t *testing.T) {
	w := newWorld(t)
	w.home()
	// Lisbon on 9 and 10 May, Madrid on 11 and 12 May: gaps under 36 hours.
	for i := 0; i < 6; i++ {
		w.add(at("2026-05-09", 10+i), opts{lat: 38.72 + float64(i)*0.001, lon: -9.14})
	}
	for i := 0; i < 3; i++ {
		w.add(at("2026-05-10", 12+i), opts{lat: 38.72, lon: -9.14})
	}
	for i := 0; i < 4; i++ {
		w.add(at("2026-05-11", 12+i), opts{lat: 40.42, lon: -3.70})
	}
	w.generate()

	trips := w.ofKind(memories.KindTrip)
	if len(trips) != 1 {
		t.Fatalf("trips = %+v", trips)
	}
	m := trips[0]
	if m.Kicker != "Trip" || m.Title != "Lisbon and Madrid, May 2026" || m.Count != 13 || m.Key != "trip:2026-05-09_2026-05-11" {
		t.Errorf("%+v", m)
	}
}

func TestTripNamedByTheNearestCityOfItsMedian(t *testing.T) {
	w := newWorld(t)
	w.home()
	for d := 3; d <= 5; d++ {
		for i := 0; i < 4; i++ {
			w.add(at(fmt.Sprintf("2026-09-%02d", d), 9+i), opts{lat: 48.86 + float64(i)*0.002, lon: 2.35})
		}
	}
	w.generate()
	trips := w.ofKind(memories.KindTrip)
	if len(trips) != 1 || trips[0].Title != "Paris, September 2026" || trips[0].Count != 12 {
		t.Errorf("%+v", trips)
	}
}

func TestTripNeedsTenPhotosTwoDaysAndNoGapOf36Hours(t *testing.T) {
	w := newWorld(t)
	w.home()
	// Nine photos over two days: too few. One day with twelve: too short.
	for i := 0; i < 9; i++ {
		w.add(at(fmt.Sprintf("2026-03-%02d", 1+i/5), 10+i%5), opts{lat: 41.9, lon: 12.5})
	}
	for i := 0; i < 12; i++ {
		w.add(at("2026-04-10", 8+i), opts{lat: 41.9, lon: 12.5})
	}
	// Two days apart (a gap of more than 36 hours) splits eight and eight.
	for i := 0; i < 8; i++ {
		w.add(at("2026-06-01", 8+i), opts{lat: 45.46, lon: 9.19})
		w.add(at("2026-06-04", 8+i), opts{lat: 45.46, lon: 9.19})
	}
	w.generate()
	if trips := w.ofKind(memories.KindTrip); len(trips) != 0 {
		t.Errorf("unexpected trips: %+v", trips)
	}
}

func TestNoHomeNoTrips(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 19; i++ { // one short of the 20 geotagged photos in 12 months needed to tell home
		w.add(at("2026-05-01", 1+i), opts{lat: 38.72, lon: -9.14})
	}
	for d := 10; d <= 12; d++ { // a trip to Tokyo, but long ago
		for j := 0; j < 5; j++ {
			w.add(at(fmt.Sprintf("2024-02-%02d", d), 8+j), opts{lat: 35.68, lon: 139.69})
		}
	}
	w.generate()
	if trips := w.ofKind(memories.KindTrip); len(trips) != 0 {
		t.Errorf("trips without a home: %+v", trips)
	}
}

func TestHighlightsNeedFortyPhotosWithoutScreenshots(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 39; i++ { // August: 39
		w.add(at(fmt.Sprintf("2026-08-%02d", 1+i%28), 8+i%10), opts{})
	}
	for i := 0; i < 40; i++ { // September: 40
		w.add(at(fmt.Sprintf("2026-09-%02d", 1+i%28), 8+i%10), opts{})
	}
	for i := 0; i < 45; i++ { // July: 45 including 6 screenshots, 39 remain
		w.add(at(fmt.Sprintf("2026-07-%02d", 1+i%28), 8+i%10), opts{screenshot: i < 6})
	}
	w.generate()
	got := w.ofKind(memories.KindHighlights)
	if len(got) != 1 || got[0].Title != "September 2026" || got[0].Kicker != "Highlights" || got[0].Count != 40 ||
		got[0].Key != "highlights:2026-09-01_2026-09-30" {
		t.Errorf("%+v", got)
	}
}

func TestHighlightsCurrentMonthAfterDay20(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 40; i++ {
		w.add(at(fmt.Sprintf("2026-10-%02d", 1+i%12), 8+i%10), opts{})
	}
	w.generate()
	if got := w.ofKind(memories.KindHighlights); len(got) != 0 {
		t.Errorf("the 13th: %+v", got)
	}
	if err := memories.Generate(w.app, w.ws.Id, time.Date(2026, 10, 21, 8, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	if got := w.ofKind(memories.KindHighlights); len(got) != 1 || got[0].Title != "October 2026" {
		t.Errorf("the 21st: %+v", got)
	}
}

func TestStorySelection(t *testing.T) {
	w := newWorld(t)
	// Ten days, six photos each; day 1 holds five identical shots; every sixth photo is a video.
	var favs []string
	for d := 1; d <= 10; d++ {
		for i := 0; i < 6; i++ {
			o := opts{}
			if d == 1 && i < 5 {
				o.hash = "AAAAAAAAAAAA" // near-duplicates of each other
			}
			if (d*6+i)%6 == 0 {
				o.video = true
			}
			id := w.add(at(fmt.Sprintf("2026-09-%02d", d), 8+i), o)
			if d == 7 && i == 3 {
				favs = append(favs, id)
			}
		}
	}
	for _, id := range favs {
		if _, err := w.app.DB().NewQuery("INSERT INTO user_item_state (id, user, item, starred, created, updated) VALUES ({:id}, {:u}, {:i}, 1, '', '')").
			Bind(dbx.Params{"id": id + "s", "u": w.user.Id, "i": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	w.generate()
	h := w.ofKind(memories.KindHighlights)
	if len(h) != 1 {
		t.Fatalf("%+v", h)
	}
	if h[0].Cover != favs[0] {
		t.Errorf("cover = %s, want the favourite %s", h[0].Cover, favs[0])
	}
	story, err := memories.StoryOf(w.app, h[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if story[0] != favs[0] {
		t.Errorf("a favourite goes first: %v", story[:2])
	}
	if len(story) < 20 || len(story) > 30 {
		t.Errorf("story length %d", len(story))
	}
	days := map[string]int{}
	videos, dup := 0, 0
	for _, id := range story {
		var taken, hash, mime string
		_ = w.app.DB().NewQuery("SELECT takenAt, thumbHash, mime FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&taken, &hash, &mime)
		days[taken[:10]]++
		if strings.HasPrefix(mime, "video/") {
			videos++
		}
		if hash == "AAAAAAAAAAAA" {
			dup++
		}
	}
	if dup != 1 {
		t.Errorf("near-duplicates collapse to one, got %d", dup)
	}
	if videos*5 > len(story) {
		t.Errorf("%d videos in %d photos is more than one in five", videos, len(story))
	}
	if len(days) < 10 {
		t.Errorf("the story should reach every day, reached %d", len(days))
	}
	for d, n := range days {
		if n > 4 {
			t.Errorf("%s has %d photos in the story", d, n)
		}
	}
}

func TestGenerationIsDeterministic(t *testing.T) {
	w := newWorld(t)
	w.home()
	for y := 2023; y <= 2025; y++ {
		for i := 0; i < 3; i++ {
			w.add(at(fmt.Sprintf("%d-10-13", y), 9+i), opts{})
		}
	}
	for i := 0; i < 12; i++ {
		w.add(at(fmt.Sprintf("2026-05-%02d", 9+i/4), 10+i%4), opts{lat: 48.86, lon: 2.35})
	}
	for i := 0; i < 50; i++ {
		w.add(at(fmt.Sprintf("2026-09-%02d", 1+i%25), 8+i%10), opts{})
	}
	describe := func() string {
		var out []string
		for _, m := range w.all() {
			out = append(out, fmt.Sprint(m.Key, "|", m.Title, "|", m.Cover, "|", m.Count))
		}
		return strings.Join(out, "\n")
	}
	w.generate()
	first := describe()
	_, _ = w.app.DB().NewQuery("DELETE FROM memories").Execute()
	w.generate()
	if second := describe(); first != second {
		t.Errorf("two runs differ:\n%s\n%s", first, second)
	}
	if len(w.all()) < 5 {
		t.Errorf("expected three on-this-day, a trip and highlights, got %+v", w.all())
	}
}

func TestRegenerationKeepsHiddenAndRebuildsOnCountChange(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 40; i++ {
		w.add(at(fmt.Sprintf("2026-09-%02d", 1+i%25), 8+i%10), opts{})
	}
	w.generate()
	h := w.ofKind(memories.KindHighlights)[0]
	if _, err := w.app.DB().NewQuery("UPDATE memories SET hiddenBy = {:h} WHERE id = {:id}").Bind(dbx.Params{"h": `["someone"]`, "id": h.ID}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.generate()
	if got := w.ofKind(memories.KindHighlights)[0]; got.ID != h.ID || got.Hidden != `["someone"]` {
		t.Errorf("an unchanged memory must be kept as is: %+v", got)
	}
	for i := 0; i < 5; i++ {
		w.add(at("2026-09-26", 8+i), opts{})
	}
	w.generate()
	got := w.ofKind(memories.KindHighlights)[0]
	if got.ID != h.ID || got.Count != 45 || got.Hidden != `["someone"]` {
		t.Errorf("a changed count rebuilds the row but keeps who hid it: %+v", got)
	}
	// Photos going away removes the memory.
	_, _ = w.app.DB().NewQuery("UPDATE items SET deleted = '2026-10-01 00:00:00.000Z' WHERE takenAt LIKE '2026-09-%'").Execute()
	w.generate()
	if left := w.ofKind(memories.KindHighlights); len(left) != 0 {
		t.Errorf("%+v", left)
	}
}

func TestDebouncerFiresOnceAfterABatch(t *testing.T) {
	fired := make(chan string, 4)
	d := memories.NewDebouncer(func(ws string) { fired <- ws })
	d.Delay = 40 * time.Millisecond
	for i := 0; i < 19; i++ {
		d.Note("w1")
	}
	if d.Pending("w1") {
		t.Error("19 photos are not a batch")
	}
	d.Note("w1")
	d.Note("w1") // later notes push the run back
	if !d.Pending("w1") {
		t.Error("20 photos make a batch")
	}
	select {
	case ws := <-fired:
		if ws != "w1" {
			t.Errorf("fired for %q", ws)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the debounced run never fired")
	}
	select {
	case ws := <-fired:
		t.Errorf("fired twice (%s)", ws)
	case <-time.After(150 * time.Millisecond):
	}
	if d.Pending("w1") {
		t.Error("still pending after firing")
	}
}

// Memories are built from the photos Photos shows: with no folder in scope nothing is generated, and the
// photos come back when the scope does.
func TestMemoriesFollowThePhotosFolders(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 3; i++ {
		w.add(at("2025-10-13", 9+i), opts{})
	}
	if _, err := w.app.DB().NewQuery("DELETE FROM photo_scopes").Execute(); err != nil {
		t.Fatal(err)
	}
	w.generate()
	if got := w.ofKind(memories.KindOnThisDay); len(got) != 0 {
		t.Fatalf("photos outside the Photos folders made %d memories", len(got))
	}
	if _, err := w.app.DB().NewQuery("INSERT INTO photo_scopes (workspace, prefix) VALUES ({:ws}, '')").Bind(dbx.Params{"ws": w.ws.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.generate()
	if got := w.ofKind(memories.KindOnThisDay); len(got) == 0 {
		t.Fatalf("photos inside made %d memories, want some", len(got))
	}
}
