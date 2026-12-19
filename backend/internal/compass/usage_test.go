// @file usage_test.go
// @description Tests Settings › Compass, AI use: the server owner gets Compass's own usage of Drift as Compass sends it (with Drift's token, as a person's call), a member is refused, no Compass and a Compass without the endpoint are 404, and a failing Compass is 502.
package compass_test

import (
	"net/http"
	"testing"
)

const usageBody = `{"app":"drift","windows":{"24h":{"total":{"requests":12,"ok":11,"errors":1,"compute_s":40.5,"latency":{"count":12,"p50_ms":900,"p95_ms":4100}},"functions":{"embed/text":{"requests":10,"compute_s":5}}},"7d":{"total":{"requests":80}}}}`

func TestUsageIsTheServerOwnersAndComesFromCompass(t *testing.T) {
	w := newWorld(t, false)
	if code, _ := w.call("GET", "/api/compass/usage", w.owner, ""); code != http.StatusNotFound {
		t.Fatalf("without Compass: %d", code)
	}
	w.call("PUT", "/api/compass/settings", w.owner, `{"url":"`+w.fake.srv.URL+`","token":"tok"}`)
	if code, _ := w.call("GET", "/api/compass/usage", w.member, ""); code != http.StatusForbidden {
		t.Fatalf("member read the usage: %d", code)
	}

	// An older Compass has no usage endpoint.
	w.fake.answer = func(path string, _ map[string]any) (int, string) {
		if path == "/v1/usage" {
			return http.StatusNotFound, `{"error":{"code":"not_found","message":"no"}}`
		}
		return 0, ""
	}
	if code, _ := w.call("GET", "/api/compass/usage", w.owner, ""); code != http.StatusNotFound {
		t.Fatalf("old Compass: %d", code)
	}

	w.fake.answer = func(path string, _ map[string]any) (int, string) {
		if path == "/v1/usage" {
			return http.StatusOK, usageBody
		}
		return 0, ""
	}
	code, out := w.call("GET", "/api/compass/usage", w.owner, "")
	if code != http.StatusOK || out["app"] != "drift" {
		t.Fatalf("usage: %d %v", code, out)
	}
	day := out["windows"].(map[string]any)["24h"].(map[string]any)
	if day["total"].(map[string]any)["requests"] != float64(12) {
		t.Fatalf("totals: %v", day)
	}
	if w.fake.prios[len(w.fake.prios)-1] != "now" {
		t.Fatalf("asked as background work: %v", w.fake.prios)
	}

	w.fake.answer = func(path string, _ map[string]any) (int, string) {
		if path == "/v1/usage" {
			return http.StatusInternalServerError, `{"error":{"code":"internal","message":"boom"}}`
		}
		return 0, ""
	}
	if code, _ := w.call("GET", "/api/compass/usage", w.owner, ""); code != http.StatusBadGateway {
		t.Fatalf("failing Compass: %d", code)
	}
}
