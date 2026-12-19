package restore

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCopyFileRefusesBlobValuesOutsideTheStoreLayout(t *testing.T) {
	dir := t.TempDir()
	storage := filepath.Join(dir, "storage")
	secret := filepath.Join(dir, "secret.txt")
	if err := os.WriteFile(secret, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, blob := range []string{"../secret.txt", "blobs/../../secret.txt", secret, "blobs/ab/" + strings.Repeat("A", 64), "blobs/ab/short"} {
		sum := &Summary{}
		s := newDirSink(filepath.Join(dir, "out"), storage, sum, "T: ")
		s.dry = true
		if err := s.copyFile("x.txt", blob, time.Now()); err != nil {
			t.Fatal(err)
		}
		if len(sum.Skipped) != 1 || !strings.Contains(sum.Skipped[0], "invalid stored file") || sum.Files != 0 {
			t.Errorf("%q was not skipped: %+v", blob, sum)
		}
	}
}
