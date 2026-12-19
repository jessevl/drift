// @file settings_routes_test.go
// @description GET/PUT /api/photos/settings: members read the map background and whether a service is set, only the server owner sees the address or changes anything, bad values are refused, and saving a service queues the relabel and service jobs.
package places_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/jobs"
	"drift/internal/places"
	"drift/internal/testutil"
)

func TestPhotosSettings(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		jobs.New(app, 1)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			places.RegisterSettingsRoutes(se.Router)
			return se.Next()
		})
	})
	t.Cleanup(func() { places.SetServiceEnabled(false) })
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	owner.Set("owner", true)
	if err := s.App.Save(owner); err != nil {
		t.Fatal(err)
	}
	ownerTok := testutil.Token(t, owner)
	memberTok := testutil.Token(t, testutil.CreateUser(t, s.App, "m@example.com"))
	testutil.CreateWorkspace(t, s.App, owner, "W")

	get := func(tok string) map[string]any {
		rec := s.Get("/api/photos/settings", tok)
		var out map[string]any
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
			t.Fatalf("get: %d %s", rec.Code, rec.Body.String())
		}
		return out
	}
	if rec := s.Get("/api/photos/settings", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", rec.Code)
	}
	m := get(memberTok)
	if m["canManage"] != false || m["basemap"].(map[string]any)["mode"] != "osm" || m["service"].(map[string]any)["url"] != nil {
		t.Errorf("member view: %v", m)
	}
	put := func(tok, body string) int {
		return s.Do(testutil.Request{Method: "PUT", URL: "/api/photos/settings", Token: tok, Body: body}).Code
	}
	if code := put(memberTok, `{"basemap":{"mode":"outline"}}`); code != http.StatusForbidden {
		t.Errorf("member put: %d", code)
	}
	for _, bad := range []string{`{"basemap":{"mode":"satellite"}}`, `{"basemap":{"mode":"pack"}}`, `{"service":{"url":"ftp://x"}}`} {
		if code := put(ownerTok, bad); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
	ts := httptest.NewServer(http.NotFoundHandler())
	defer ts.Close()
	if code := put(ownerTok, `{"basemap":{"mode":"outline"},"service":{"url":"`+ts.URL+`/","kind":"photon"}}`); code != http.StatusOK {
		t.Fatalf("owner put: %d", code)
	}
	o := get(ownerTok)
	svc := o["service"].(map[string]any)
	if o["canManage"] != true || svc["url"] != ts.URL || svc["kind"] != "photon" || svc["enabled"] != true {
		t.Errorf("owner view: %v", o)
	}
	if b := o["basemap"].(map[string]any); b["mode"] != "outline" {
		t.Errorf("basemap: %v", b)
	}
	if m := get(memberTok); m["service"].(map[string]any)["enabled"] != true || m["service"].(map[string]any)["url"] != nil {
		t.Errorf("a member must see that a service is set but not where: %v", m)
	}
	var queued []string
	if err := s.App.DB().NewQuery(`SELECT type FROM jobs WHERE state = 'pending' ORDER BY type`).Column(&queued); err != nil {
		t.Fatal(err)
	}
	if len(queued) != 2 || queued[0] != places.RelabelJob || queued[1] != places.ServiceJob {
		t.Errorf("queued jobs: %v", queued)
	}
	// Setting the same service again queues nothing new; clearing it turns the service off.
	_, _ = s.App.DB().NewQuery(`DELETE FROM jobs`).Execute()
	put(ownerTok, `{"service":{"url":"`+ts.URL+`","kind":"photon"}}`)
	var n int
	_ = s.App.DB().NewQuery(`SELECT COUNT(*) FROM jobs`).Row(&n)
	if n != 0 {
		t.Errorf("an unchanged service queued %d jobs", n)
	}
	put(ownerTok, `{"service":{"url":""}}`)
	if get(ownerTok)["service"].(map[string]any)["enabled"] != false {
		t.Error("the service did not turn off")
	}
}
