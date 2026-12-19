// @file service_test.go
// @description Tier 3 and the relabel job against a temporary app and a local httptest server (never the network): settings validation, the street service parsers, the paced job filling geo_cache per cell, off by default, and the geo-relabel walk (old strings become ids, a current version is skipped, the walk uses idx_items_gps and continues in batches).
package places

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/jobs"
	"drift/internal/testutil"
)

func TestServiceConfigValidation(t *testing.T) {
	good, err := ServiceConfig{URL: " https://nominatim.example.lan/ "}.Validate()
	if err != nil || good.URL != "https://nominatim.example.lan" || good.Kind != KindNominatim {
		t.Errorf("good: %+v %v", good, err)
	}
	for _, bad := range []ServiceConfig{{URL: "ftp://x"}, {URL: "http://u:p@host"}, {URL: "https://h/?q=1"}, {URL: "not a url"}, {URL: "https://h", Kind: "google"}} {
		if _, err := bad.Validate(); err == nil {
			t.Errorf("%+v accepted", bad)
		}
	}
	if off, err := (ServiceConfig{}).Validate(); err != nil || off.Enabled() {
		t.Errorf("off: %+v %v", off, err)
	}
}

func TestParsers(t *testing.T) {
	if got := parseNominatim([]byte(`{"name":"Torre de Belém","address":{"road":"Av. Brasília","city":"Lisboa"}}`)); got != "Torre de Belém" {
		t.Errorf("nominatim landmark %q", got)
	}
	if got := parseNominatim([]byte(`{"name":"Lisboa","address":{"road":"Rua Augusta","city":"Lisboa"}}`)); got != "Rua Augusta" {
		t.Errorf("nominatim street %q", got)
	}
	if got := parsePhoton([]byte(`{"features":[{"properties":{"street":"Rua Augusta","city":"Lisboa"}}]}`)); got != "Rua Augusta" {
		t.Errorf("photon %q", got)
	}
	if parseNominatim([]byte(`nonsense`)) != "" || parsePhoton([]byte(`{"features":[]}`)) != "" {
		t.Error("garbage must give nothing")
	}
}

type env struct {
	app *tests.TestApp
	mgr *jobs.Manager
	g   *Geocoder
	ws  *core.Record
}

func newEnv(t *testing.T) *env {
	t.Helper()
	app := testutil.NewApp(t)
	owner := testutil.CreateUser(t, app, "o@example.com")
	e := &env{app: app, mgr: jobs.New(app, 1), ws: testutil.CreateWorkspace(t, app, owner, "W")}
	e.g = NewGeocoder(app)
	e.g.Interval = time.Millisecond
	t.Cleanup(func() { SetServiceEnabled(false) })
	return e
}

func (e *env) photo(t *testing.T, name string, lat, lon float64, meta string) string {
	t.Helper()
	it := testutil.CreateItem(t, e.app, e.ws, "", name, "file")
	if _, err := e.app.DB().NewQuery(`UPDATE items SET lat = {:lat}, lon = {:lon}, meta = {:meta}, mime = 'image/jpeg' WHERE id = {:id}`).
		Bind(dbx.Params{"lat": lat, "lon": lon, "meta": meta, "id": it.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	return it.Id
}

func (e *env) place(t *testing.T, id string) string {
	t.Helper()
	var p string
	if err := e.app.DB().NewQuery(`SELECT COALESCE(json_extract(meta, '$.place'), '') FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": id}).Row(&p); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestServiceJobFillsTheCachePerCellAndIsPaced(t *testing.T) {
	e := newEnv(t)
	var hits atomic.Int32
	var seen []string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		seen = append(seen, r.URL.RawQuery)
		fmt.Fprint(w, `{"name":"","address":{"road":"Rua Augusta","city":"Lisboa"}}`)
	}))
	defer ts.Close()

	// Three photos, two cells (the first two are about 20 m apart).
	e.photo(t, "a.jpg", 38.72234, -9.13931, "{}")
	e.photo(t, "b.jpg", 38.72241, -9.13925, "{}")
	e.photo(t, "c.jpg", 41.1496, -8.6110, "{}")

	// Off by default: the job asks nothing.
	if err := e.g.runService(context.Background(), jobs.Job{}); err != nil || hits.Load() != 0 {
		t.Fatalf("off: %v, %d requests", err, hits.Load())
	}
	if _, err := SaveServiceConfig(e.app, ServiceConfig{URL: ts.URL}); err != nil {
		t.Fatal(err)
	}
	if ref := mustLocate(t, 38.72234, -9.13931); ref.Cell != "38722,-9139" {
		t.Errorf("the ref carries no cell once a service is set: %+v", ref)
	}
	if err := e.g.runService(context.Background(), jobs.Job{}); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 2 {
		t.Errorf("%d requests for two cells", hits.Load())
	}
	for _, q := range seen {
		if strings.Contains(q, "38.72234") || !strings.Contains(q, "lat=") {
			t.Errorf("an exact position was sent: %s", q)
		}
	}
	if got := CachedDetail(e.app, "38722,-9139"); got != "Rua Augusta" {
		t.Errorf("cached detail %q", got)
	}
	// A second run has nothing left to ask.
	if err := e.g.runService(context.Background(), jobs.Job{}); err != nil || hits.Load() != 2 {
		t.Errorf("second run: %v, %d requests", err, hits.Load())
	}

	// Turning it off forgets the answers.
	if _, err := SaveServiceConfig(e.app, ServiceConfig{}); err != nil {
		t.Fatal(err)
	}
	if CachedDetail(e.app, "38722,-9139") != "" {
		t.Error("the cache survived turning the service off")
	}
}

func TestServiceErrorsAreRetried(t *testing.T) {
	e := newEnv(t)
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "slow down", http.StatusTooManyRequests) }))
	defer ts.Close()
	e.photo(t, "a.jpg", 38.7, -9.1, "{}")
	if _, err := SaveServiceConfig(e.app, ServiceConfig{URL: ts.URL, Kind: KindPhoton}); err != nil {
		t.Fatal(err)
	}
	if err := e.g.runService(context.Background(), jobs.Job{}); err == nil {
		t.Error("a 429 must fail the run so the queue retries it")
	}
	if CachedDetail(e.app, "38700,-9100") != "" {
		t.Error("a failed request was cached")
	}
}

func TestRelabelRewritesOldValuesAndSkipsCurrent(t *testing.T) {
	e := newEnv(t)
	old := e.photo(t, "old.jpg", 38.7223, -9.1393, `{"place":"Lisbon, Portugal","geo":1}`)
	none := e.photo(t, "none.jpg", 30, -40, `{"place":"Nowhere, Land"}`) // the Atlantic: now a sea
	cur := e.photo(t, "cur.jpg", 48.8566, 2.3522, `{"geo":1}`)
	ref, _ := Locate(48.8566, 2.3522)
	if _, err := e.app.DB().NewQuery(`UPDATE items SET meta = json_set(meta, '$.place', json({:p})) WHERE id = {:id}`).Bind(dbx.Params{"p": strings.Replace(ref.JSON(), `"level":"city"`, `"level":"city","distKm":0`, 1), "id": cur}).Execute(); err != nil {
		t.Fatal(err)
	}
	before := e.place(t, cur)
	var told []string
	e.g.Changed = func(ws string) { told = append(told, ws) }

	if err := e.g.runRelabel(context.Background(), jobs.Job{Workspace: e.ws.Id, Target: e.ws.Id + ":"}); err != nil {
		t.Fatal(err)
	}
	r, ok := ParseRef(e.place(t, old))
	if !ok || r.Legacy() || r.CC != "PT" || r.V != Version() || r.GeonameID == 0 {
		t.Errorf("old value not rewritten: %+v", r)
	}
	if s, _ := ParseRef(e.place(t, none)); s.Level != LevelSea {
		t.Errorf("sea: %+v", s)
	}
	if e.place(t, cur) != before {
		t.Error("a photo with the current version was rewritten")
	}
	if len(told) != 1 || told[0] != e.ws.Id {
		t.Errorf("cache invalidation: %v", told)
	}
	// Other meta keys survive.
	var geo int
	if err := e.app.DB().NewQuery(`SELECT json_extract(meta, '$.geo') FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": old}).Row(&geo); err != nil || geo != 1 {
		t.Errorf("meta.geo lost: %v %d", err, geo)
	}
	// A second run changes nothing.
	told = nil
	if err := e.g.runRelabel(context.Background(), jobs.Job{Workspace: e.ws.Id, Target: e.ws.Id + ":"}); err != nil || len(told) != 0 {
		t.Errorf("second run: %v %v", err, told)
	}
}

func TestRelabelWalksInBatchesFromTheCursor(t *testing.T) {
	e := newEnv(t)
	e.g.Changed = nil
	e.mgr = jobs.New(e.app, 1) // makes jobs.Get(app) work
	for i := 0; i < RelabelBatch+5; i++ {
		e.photo(t, fmt.Sprintf("p%04d.jpg", i), 38.0+float64(i)*0.0001, -9.1, `{"place":"X, Y"}`)
	}
	if err := e.g.runRelabel(context.Background(), jobs.Job{Workspace: e.ws.Id, Target: e.ws.Id + ":"}); err != nil {
		t.Fatal(err)
	}
	var target string
	if err := e.app.DB().NewQuery(`SELECT target FROM jobs WHERE type = {:t} AND state = 'pending'`).Bind(dbx.Params{"t": RelabelJob}).Row(&target); err != nil {
		t.Fatalf("the next batch was not queued: %v", err)
	}
	lat, lon, rid := parseCursor(target)
	if lat < 38.09 || lon != -9.1 || rid == 0 {
		t.Errorf("cursor %q -> %v %v %v", target, lat, lon, rid)
	}
	if err := e.g.runRelabel(context.Background(), jobs.Job{Workspace: e.ws.Id, Target: target}); err != nil {
		t.Fatal(err)
	}
	var legacy int
	if err := e.app.DB().NewQuery(`SELECT COUNT(*) FROM items WHERE json_extract(meta, '$.place') = 'X, Y'`).Row(&legacy); err != nil || legacy != 0 {
		t.Errorf("%d photos still carry the old label (%v)", legacy, err)
	}
}

func TestRelabelQueryUsesTheGPSIndex(t *testing.T) {
	e := newEnv(t)
	plan := testutil.ExplainPlan(t, e.app, RelabelQuery, dbx.Params{"ws": "w", "lat": -1000.0, "lon": -1000.0, "rid": 0, "n": 10})
	if !strings.Contains(plan, "idx_items_gps") {
		t.Errorf("the relabel walk does not use idx_items_gps:\n%s", plan)
	}
	if strings.Contains(plan, "USE TEMP B-TREE FOR ORDER BY") {
		t.Errorf("the walk sorts instead of reading the index in order:\n%s", plan)
	}
}

func TestCursorRoundTrip(t *testing.T) {
	lat, lon, rid := parseCursor(cursorTarget("ws1", 38.7223, -9.1393, 42))
	if lat != 38.7223 || lon != -9.1393 || rid != 42 {
		t.Errorf("%v %v %v", lat, lon, rid)
	}
	if lat, _, _ := parseCursor("ws1:"); lat != -1000 {
		t.Error("an empty cursor starts at the beginning")
	}
}
