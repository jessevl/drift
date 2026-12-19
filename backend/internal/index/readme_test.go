// @file readme_test.go
// @description Runs the shell example of README.txt against a generated index, so the documented way to rebuild files by hand works.
package index

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"drift/internal/index/indextest"
)

func needTools(t *testing.T) {
	t.Helper()
	for _, tool := range []string{"sh", "awk", "cp", "mkdir", "dirname"} {
		if _, err := exec.LookPath(tool); err != nil {
			t.Skipf("no %s on this machine", tool)
		}
	}
}

func runScript(t *testing.T, storage, indexFile, target string) (stderr string) {
	t.Helper()
	script := filepath.Join(t.TempDir(), "rebuild.sh")
	if err := os.WriteFile(script, []byte(ReadmeScript), 0o644); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("sh", script, storage, indexFile, target)
	var errOut strings.Builder
	cmd.Stderr = &errOut
	if out, err := cmd.Output(); err != nil {
		t.Fatalf("script failed: %v\n%s\n%s", err, out, errOut.String())
	}
	return errOut.String()
}

func TestReadmeScriptRebuildsTheLiveFiles(t *testing.T) {
	needTools(t)
	f := indextest.New(t)
	f.Populate()
	write(t, f, Options{})
	target := filepath.Join(t.TempDir(), "out")
	runScript(t, filepath.Join(f.App.DataDir(), "storage"), indexPath(f, f.Workspace.Id), target)

	for path, want := range map[string]string{"Docs/Taxes/2024.txt": "tax 2024", "Docs/readme.md": "two", "Docs/dup.txt": "shared bytes", "root.bin": "shared bytes"} {
		if got, err := os.ReadFile(filepath.Join(target, path)); err != nil || string(got) != want {
			t.Errorf("%s = %q, %v; want %q", path, got, err, want)
		}
	}
	if st, err := os.Stat(filepath.Join(target, "Empty")); err != nil || !st.IsDir() {
		t.Errorf("the empty folder was not rebuilt: %v", err)
	}
	for _, gone := range []string{"Docs/old.txt", "Docs/Plan.dpage", "Tasks.dtasks"} {
		if _, err := os.Stat(filepath.Join(target, gone)); err == nil {
			t.Errorf("%s was rebuilt, but it is trash or native", gone)
		}
	}
}

func TestReadmeScriptHandlesAwkwardNames(t *testing.T) {
	needTools(t)
	dir := t.TempDir()
	storage := filepath.Join(dir, "storage")
	if err := os.MkdirAll(filepath.Join(storage, "blobs", "aa"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage, "blobs", "aa", "aaa"), []byte("bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	var rows []string
	for _, e := range []Entry{
		{State: StateLive, Kind: KindDir, Path: "- dash dir"},
		{State: StateLive, Kind: KindFile, Path: "- dash dir/-leading dash.txt", Blob: "blobs/aa/aaa", Size: 5},
		{State: StateLive, Kind: KindFile, Path: "  spaces  in  name .txt", Blob: "blobs/aa/aaa", Size: 5},
		{State: StateLive, Kind: KindFile, Path: `back\slash.txt`, Blob: "blobs/aa/aaa", Size: 5},
		{State: StateLive, Kind: KindFile, Path: "no bytes.txt", Size: 0},
		{State: StateLive, Kind: KindDir, Path: "empty"},
	} {
		rows = append(rows, e.Line())
	}
	indexFile := filepath.Join(dir, "x.tsv")
	if err := os.WriteFile(indexFile, []byte("# drift index v1\n# columns: "+Columns+"\n"+strings.Join(rows, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(dir, "out")
	stderr := runScript(t, storage, indexFile, target)
	for _, p := range []string{"- dash dir/-leading dash.txt", "  spaces  in  name .txt", "empty"} {
		if _, err := os.Stat(filepath.Join(target, p)); err != nil {
			t.Errorf("%q was not rebuilt: %v", p, err)
		}
	}
	if !strings.Contains(stderr, "skipped (needs unescaping)") {
		t.Errorf("the name with a backslash was not reported: %q", stderr)
	}
	if _, err := os.Stat(filepath.Join(target, `back\slash.txt`)); err == nil {
		t.Error("a name that needs unescaping was written under its escaped name")
	}
}

func TestReadmeContainsTheScript(t *testing.T) {
	if !strings.Contains(Readme, ReadmeScript) {
		t.Error("README.txt does not hold the tested script verbatim")
	}
	for _, col := range strings.Fields(Columns) {
		if !strings.Contains(Readme, "  "+col+" ") {
			t.Errorf("README.txt does not explain the column %q", col)
		}
	}
}
