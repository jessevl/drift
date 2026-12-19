// @file zone_test.go
// @description Memories in the viewer's time zone: On this day follows the local capture day and the viewer's zone (users.timezone, then X-Drift-TZ, then the server's), cards exist for the server's yesterday, today and tomorrow, and unknown zone names fall through.
package memories_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/memories"
	"drift/internal/testutil"
)

// zoneWorld seeds three years of photos on 13 October with the 2022 ones at 00:30+01:00 (stored as 23:30Z on the 12th),
// and generates at 23:00 UTC on 12 October: it is already the 13th in Tokyo (08:00) and still the 12th in New York.
func zoneWorld(t *testing.T) *api {
	t.Helper()
	was := time.Local
	time.Local = time.UTC // the server's zone, the last resort of ViewerLocation
	t.Cleanup(func() { time.Local = was })
	a := newAPI(t)
	at := time.Date(2026, 10, 12, 23, 0, 0, 0, time.UTC)
	memories.Now = func() time.Time { return at }
	for y := 2024; y <= 2025; y++ {
		for i := 0; i < 3; i++ {
			a.photo(fmt.Sprintf("%d-10-13 %02d:00:00.000Z", y, 9+i), 0, 0)
		}
	}
	// 2022: three photos taken at 00:30 local on the 13th in Lisbon (UTC+1); their UTC time is the 12th.
	for i := 0; i < 3; i++ {
		id := a.photo(fmt.Sprintf("2022-10-12 23:%02d:00.000Z", 30+i), 0, 0)
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET takenOffset = 60 WHERE id = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	if err := memories.Generate(a.s.App, a.ws.Id, at); err != nil {
		t.Fatal(err)
	}
	return a
}

func (a *api) onThisDay(token, zone string) []map[string]any {
	a.t.Helper()
	rec := a.s.Do(testutil.Request{Method: "GET", URL: "/api/memories?workspace=" + a.ws.Id, Token: token, Headers: map[string]string{memories.TZHeader: zone}})
	if rec.Code != http.StatusOK {
		a.t.Fatalf("GET /api/memories: %d", rec.Code)
	}
	var out []map[string]any
	body := map[string]any{}
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	for _, c := range body["memories"].([]any) {
		if m := c.(map[string]any); m["kind"] == "on-this-day" {
			out = append(out, m)
		}
	}
	return out
}

func TestOnThisDayFollowsTheViewersZone(t *testing.T) {
	a := zoneWorld(t)
	// titleDay is the day of the first card's title ("13 October 2025": the memory is for that day of the year).
	titleDay := func(cards []map[string]any) string {
		if len(cards) == 0 {
			return ""
		}
		return strings.SplitN(cards[0]["title"].(string), " October", 2)[0]
	}
	// 08:00 on the 13th in Tokyo: the card of the 13th (2022 counts under it by its local capture time).
	tokyo := a.onThisDay(a.owner, "Asia/Tokyo")
	if len(tokyo) != 3 || titleDay(tokyo) != "13" {
		t.Fatalf("Tokyo sees %d cards starting with day %q, want 3 for the 13th", len(tokyo), titleDay(tokyo))
	}
	// 19:00 on the 12th in New York: the card of the 12th (its window reaches the photos of the 13th).
	if got := a.onThisDay(a.owner, "America/New_York"); titleDay(got) != "12" {
		t.Errorf("New York sees day %q, want 12", titleDay(got))
	}
	// An unknown zone falls through to the server's zone (UTC in the test): the 12th.
	if got := a.onThisDay(a.owner, "Mars/Olympus"); titleDay(got) != "12" {
		t.Errorf("an unknown zone shows day %q, want the server's 12", titleDay(got))
	}
	// users.timezone wins over the header.
	if _, err := a.s.App.DB().NewQuery("UPDATE users SET timezone = 'Asia/Tokyo' WHERE email = 'owner@example.com'").Execute(); err != nil {
		t.Fatal(err)
	}
	if got := a.onThisDay(a.owner, "America/New_York"); titleDay(got) != "13" {
		t.Errorf("a stored Tokyo zone shows day %q, want 13", titleDay(got))
	}
}

func TestOnThisDayCountsLocalCaptureDays(t *testing.T) {
	a := zoneWorld(t)
	var n int
	err := a.s.App.DB().NewQuery(`SELECT itemCount FROM memories WHERE key = 'on-this-day:2022-10-13'`).Row(&n)
	if err != nil || n != 3 {
		t.Errorf("the 2022 memory holds %d photos (%v), want the three taken at 00:30 local on the 13th", n, err)
	}
}

func TestLoadZone(t *testing.T) {
	for name, want := range map[string]bool{"Asia/Tokyo": true, "UTC": true, "": false, "Local": false, "Mars/Olympus": false, "../etc/passwd": false} {
		if _, ok := memories.LoadZone(name); ok != want {
			t.Errorf("LoadZone(%q) = %v, want %v", name, ok, want)
		}
	}
}
