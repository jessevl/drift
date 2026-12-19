// @file deploy_test.go
// @description Checks deploy/yard.yml against the rules of Yard's suite contract: a pinned image tag equal to VERSION, a written healthcheck, the port on 127.0.0.1 only, relative data binds, the variables without defaults and the yard.* labels.
package setup

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestYardFileFollowsTheSuiteContract(t *testing.T) {
	raw, err := os.ReadFile("../../../deploy/yard.yml")
	if err != nil {
		t.Fatal(err)
	}
	file := strings.ReplaceAll(string(raw), "\r\n", "\n")
	version, err := os.ReadFile("../../../VERSION")
	if err != nil {
		t.Fatal(err)
	}

	if m := regexp.MustCompile(`(?m)^\s+image: ghcr\.io/[^/]+/drift:(\S+)$`).FindStringSubmatch(file); m == nil {
		t.Error("image must be ghcr.io/<owner>/drift:<tag>")
	} else if m[1] == "latest" || m[1] != strings.TrimSpace(string(version)) {
		t.Errorf("image tag %q must be the release in VERSION (%s), never latest", m[1], strings.TrimSpace(string(version)))
	}
	if strings.Contains(file, "build:") {
		t.Error("the file must not build an image")
	}
	if !strings.Contains(file, "restart: unless-stopped") {
		t.Error("restart: unless-stopped is missing")
	}
	if !regexp.MustCompile(`(?m)^\s+- "127\.0\.0\.1:8090:8090"$`).MatchString(file) || regexp.MustCompile(`(?m)^\s+- "?(0\.0\.0\.0:)?\d+:\d+"?$`).MatchString(strings.ReplaceAll(file, `"127.0.0.1:8090:8090"`, "")) {
		t.Error("the only published port must be 127.0.0.1:8090:8090")
	}
	if !strings.Contains(file, "- ./data:/app/pb_data") {
		t.Error("data must be the relative bind ./data:/app/pb_data")
	}
	if regexp.MustCompile(`(?m)^volumes:`).MatchString(file) {
		t.Error("no named volumes")
	}
	for _, key := range []string{"test:", "interval:", "timeout:", "retries:", "start_period:"} {
		if !strings.Contains(file, "healthcheck:") || !strings.Contains(file, key) {
			t.Errorf("healthcheck is missing %s", key)
		}
	}
	for _, v := range []string{"DRIFT_PUBLIC_URL", "DRIFT_SETUP_TOKEN", "DRIFT_TRUSTED_PROXY_HEADERS", "DRIFT_YARD_URL", "DRIFT_SUITE_SECRET"} {
		if !strings.Contains(file, v+": ${"+v+"}") {
			t.Errorf("%s must be passed as ${%s} with no default", v, v)
		}
	}
	for _, label := range []string{"yard.name: Drift", `yard.web-port: "8090"`, "yard.health-url: /api/health", "yard.backup.mode: stop", "yard.files: /app/pb_data/storage"} {
		if !strings.Contains(file, label) {
			t.Errorf("label %q is missing", label)
		}
	}
}
