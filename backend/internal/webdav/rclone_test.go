// @file rclone_test.go
// @description Drives the real rclone against the WebDAV endpoint: a 500-file tree goes up and comes back with the same checksums, and bisync reports no changes the second time.
// Skipped when rclone is not installed (CI installs it; set DRIFT_RCLONE to use a binary outside PATH).
package webdav_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"drift/internal/config"
)

func rcloneBinary(t *testing.T) string {
	t.Helper()
	if p := os.Getenv("DRIFT_RCLONE"); p != "" {
		return p
	}
	p, err := exec.LookPath("rclone")
	if err != nil {
		t.Skip("rclone is not installed")
	}
	return p
}

// treeDigest maps every file of a directory (relative path) to its SHA-256.
func treeDigest(t *testing.T, root string) map[string]string {
	t.Helper()
	out := map[string]string{}
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, p)
		out[filepath.ToSlash(rel)] = fmt.Sprintf("%x", sha256.Sum256(b))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestRcloneCopiesATreeUpAndDownAndBisyncSettles(t *testing.T) {
	rclone := rcloneBinary(t)
	e := newEnv(t, config.Config{})

	work := t.TempDir()
	src := filepath.Join(work, "src")
	for i := 0; i < 500; i++ {
		dir := filepath.Join(src, fmt.Sprintf("dir%02d", i%10), fmt.Sprintf("sub%d", i%3))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		// Different sizes, including empty files and a few that are bigger than one read buffer.
		size := (i * 37) % 4000
		if i%50 == 0 {
			size = 300_000
		}
		body := bytes.Repeat([]byte(fmt.Sprintf("file %d\n", i)), size/4+1)[:size]
		if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("f%03d.txt", i)), body, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// A native file travels as its package, byte for byte.
	// It must be a package the server wrote itself: a hand-made one would come back in the canonical form and rclone
	// would (rightly) call the size difference corruption.
	e.do("PUT", e.at("/Seed.dpage"), pageV1)
	canonical := e.do("GET", e.at("/Seed.dpage"), "")
	if canonical.Status != 200 {
		t.Fatalf("GET seed page = %d", canonical.Status)
	}
	if err := os.WriteFile(filepath.Join(src, "dir00", "Notes.dpage"), []byte(canonical.Body), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := filepath.Join(work, "rclone.conf")
	obscured, err := exec.Command(rclone, "obscure", e.pass).Output()
	if err != nil {
		t.Fatalf("rclone obscure: %v", err)
	}
	run := func(args ...string) string {
		t.Helper()
		cmd := exec.Command(rclone, append([]string{"--config", cfg}, args...)...)
		cmd.Env = append(os.Environ(),
			"RCLONE_CONFIG_DRIFT_TYPE=webdav",
			"RCLONE_CONFIG_DRIFT_URL="+e.ts.URL+e.base,
			"RCLONE_CONFIG_DRIFT_VENDOR=other",
			"RCLONE_CONFIG_DRIFT_USER="+e.email,
			"RCLONE_CONFIG_DRIFT_PASS="+strings.TrimSpace(string(obscured)),
		)
		started := time.Now()
		out, err := cmd.CombinedOutput()
		t.Logf("rclone %s: %s", args[0], time.Since(started).Round(time.Millisecond))
		if err != nil {
			t.Fatalf("rclone %s: %v\n%s", strings.Join(args, " "), err, out)
		}
		return string(out)
	}

	run("copy", src, "drift:tree", "--transfers", "4", "--checkers", "8")
	down := filepath.Join(work, "down")
	run("copy", "drift:tree", down, "--transfers", "4", "--checkers", "8")

	want, got := treeDigest(t, src), treeDigest(t, down)
	if len(got) != len(want) || len(want) != 501 {
		t.Fatalf("files up and down: %d sent, %d returned", len(want), len(got))
	}
	for p, sum := range want {
		if got[p] != sum {
			t.Errorf("%s differs after the round trip", p)
		}
	}
	// A second copy finds nothing to do.
	if out := run("copy", src, "drift:tree", "-v"); strings.Contains(out, "Copied (new)") || strings.Contains(out, "Copied (replaced") {
		t.Errorf("a repeated copy transferred files:\n%s", out)
	}
	run("check", src, "drift:tree", "--size-only")

	// bisync: the first run establishes the baseline, the second finds no changes.
	sync := filepath.Join(work, "sync")
	if err := os.MkdirAll(sync, 0o755); err != nil {
		t.Fatal(err)
	}
	run("bisync", sync, "drift:tree", "--resync", "--compare", "size")
	for p, sum := range want {
		if treeDigest(t, sync)[p] != sum {
			t.Fatalf("bisync --resync did not bring %s down intact", p)
		}
		break
	}
	out := run("bisync", sync, "drift:tree", "--compare", "size", "-v")
	if !strings.Contains(out, "No changes found") {
		t.Errorf("the second bisync did not report 'No changes found':\n%s", out)
	}
}

// A real client reads the space of the workspace: `rclone about` asks for the quota properties (RFC 4331) by name.
func TestRcloneAboutShowsUsedAndFreeSpace(t *testing.T) {
	rclone := rcloneBinary(t)
	const limit = 1 << 30
	e := newEnv(t, config.Config{DefaultQuotaBytes: limit})
	if r := e.do("PUT", e.at("/a.bin"), strings.Repeat("x", 4096)); r.Status != 201 {
		t.Fatalf("PUT = %d %s", r.Status, r.Body)
	}
	obscured, err := exec.Command(rclone, "obscure", e.pass).Output()
	if err != nil {
		t.Fatalf("rclone obscure: %v", err)
	}
	cmd := exec.Command(rclone, "--config", filepath.Join(t.TempDir(), "rclone.conf"), "about", "drift:", "--json")
	cmd.Env = append(os.Environ(),
		"RCLONE_CONFIG_DRIFT_TYPE=webdav",
		"RCLONE_CONFIG_DRIFT_URL="+e.ts.URL+e.base,
		"RCLONE_CONFIG_DRIFT_VENDOR=other",
		"RCLONE_CONFIG_DRIFT_USER="+e.email,
		"RCLONE_CONFIG_DRIFT_PASS="+strings.TrimSpace(string(obscured)),
	)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("rclone about: %v\n%s", err, out)
	}
	var about struct {
		Used *int64 `json:"used"`
		Free *int64 `json:"free"`
	}
	if err := json.Unmarshal(out, &about); err != nil {
		t.Fatalf("rclone about answered %s: %v", out, err)
	}
	if about.Used == nil || about.Free == nil || *about.Used != 4096 || *about.Free != limit-4096 {
		t.Errorf("rclone about = %s, want used 4096 and free %d", out, limit-4096)
	}
}
