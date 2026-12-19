// @file litmus_test.go
// @description Runs litmus, the WebDAV compliance suite, against the endpoint. The basic, copymove and props groups must pass; the locks and http groups are reported.
// Skipped unless DRIFT_LITMUS_DIR points at a directory with a built litmus (the `litmus` script, its test programs and `htdocs/`); CI builds it, see .github/workflows/ci.yml.
package webdav_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"drift/internal/config"
)

var litmusSummary = regexp.MustCompile("summary for `([a-z]+)': of (\\d+) tests run: (\\d+) passed, (\\d+) failed")

func TestLitmus(t *testing.T) {
	dir := os.Getenv("DRIFT_LITMUS_DIR")
	if dir == "" {
		t.Skip("DRIFT_LITMUS_DIR is not set")
	}
	e := newEnv(t, config.Config{})

	cmd := exec.Command(filepath.Join(dir, "litmus"), "-k", e.ts.URL+e.base+"/", e.email, e.pass)
	cmd.Env = append(os.Environ(), "TESTROOT="+dir, "HTDOCS="+filepath.Join(dir, "htdocs"), "TESTS=basic copymove props locks http")
	out, _ := cmd.CombinedOutput() // litmus exits non-zero when any test fails; the summaries say which
	text := string(out)

	groups := litmusSummary.FindAllStringSubmatch(text, -1)
	if len(groups) == 0 {
		t.Fatalf("litmus printed no summary:\n%s", text)
	}
	failed := map[string]string{}
	for _, g := range groups {
		t.Logf("litmus %-9s %s tests, %s passed, %s failed", g[1], g[2], g[3], g[4])
		if g[4] != "0" {
			failed[g[1]] = g[4]
		}
	}
	for _, group := range []string{"basic", "copymove", "props"} {
		if n, bad := failed[group]; bad {
			t.Errorf("litmus %s: %s failed", group, n)
		}
	}
	if len(failed) > 0 {
		for _, line := range strings.Split(text, "\n") {
			if strings.Contains(line, "FAIL") {
				t.Log(strings.TrimSpace(line))
			}
		}
	}
}
