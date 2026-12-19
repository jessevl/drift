//go:build long

// @file long_test.go
// @description zip64: a selection holding a file over 4 GB streams into a valid archive. Run with `go test -tags long ./internal/export`; CI runs it nightly. DRIFT_LONG_ZIP_MB overrides the size (default 4200).
package export_test

import (
	"archive/zip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/types"
)

// patternStream yields n bytes of a repeating pattern without allocating them.
type patternStream struct{ left int64 }

func (p *patternStream) Read(b []byte) (int, error) {
	if p.left <= 0 {
		return 0, io.EOF
	}
	n := min(int64(len(b)), p.left)
	for i := int64(0); i < n; i++ {
		b[i] = byte(i * 7)
	}
	p.left -= n
	return int(n), nil
}

func TestZip64HoldsAFileOverFourGigabytes(t *testing.T) {
	mb := int64(4200)
	if v, err := strconv.ParseInt(os.Getenv("DRIFT_LONG_ZIP_MB"), 10, 64); err == nil && v > 0 {
		mb = v
	}
	size := mb << 20
	w := newWorld(t)

	folder := w.item("", "Huge", types.TypeFolder)
	file := w.item(folder.Id, "huge.bin", types.TypeFile)
	blob, err := w.store.Ingest(context.Background(), w.ws.Id, &patternStream{left: size}, "application/octet-stream")
	if err != nil {
		t.Fatal(err)
	}
	if err := w.s.App.RunInTransaction(func(tx core.App) error { return items.AddVersion(tx, file.Id, "", blob, "application/octet-stream") }); err != nil {
		t.Fatal(err)
	}
	small := w.file(folder.Id, "small.txt", []byte("after the big one"))
	_ = small

	srv := httptest.NewServer(w.s.Handler())
	defer srv.Close()
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/download/zip", strings.NewReader(`{"ids":["`+folder.Id+`"]}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", w.token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	out, err := os.CreateTemp(t.TempDir(), "huge-*.zip")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.Copy(out, resp.Body); err != nil {
		t.Fatal(err)
	}
	out.Close()

	zr, err := zip.OpenReader(out.Name())
	if err != nil {
		t.Fatalf("open archive: %v", err)
	}
	defer zr.Close()
	var seen int64
	for _, f := range zr.File {
		if f.Name != "Huge/huge.bin" {
			continue
		}
		if int64(f.UncompressedSize64) != size {
			t.Fatalf("recorded size %d, want %d", f.UncompressedSize64, size)
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		seen, err = io.Copy(io.Discard, rc) // the reader verifies the CRC at the end
		rc.Close()
		if err != nil {
			t.Fatalf("read huge.bin: %v", err)
		}
	}
	if seen != size {
		t.Fatalf("read %d bytes, want %d", seen, size)
	}

	// Other readers must cope too: Info-ZIP's unzip checks every entry.
	if path, err := exec.LookPath("unzip"); err == nil {
		if output, err := exec.Command(path, "-tq", out.Name()).CombinedOutput(); err != nil {
			t.Fatalf("unzip -t: %v\n%s", err, output)
		}
	}
}
