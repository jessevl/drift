// @file cookie_key_test.go
// @description The password cookie key survives a restart: a cookie signed by one service validates on a new one that reads the same key file, and the file is private.
package sharing

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCookieKeySurvivesRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "share_cookie.key")
	first, err := New(nil, Limits{}, path)
	if err != nil {
		t.Fatal(err)
	}
	second, err := New(nil, Limits{}, path)
	if err != nil {
		t.Fatal(err)
	}
	share := &shareRow{ID: "share1", PasswordHash: "hash"}
	if first.sign(share, 1234) != second.sign(share, 1234) {
		t.Error("a cookie signed before the restart does not validate after it")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("key file mode %v, want 0600", info.Mode().Perm())
	}
	other, _ := New(nil, Limits{}, "")
	if other.sign(share, 1234) == first.sign(share, 1234) {
		t.Error("an in-memory key equals the stored key")
	}
}

func TestCookieKeyDamagedFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "share_cookie.key")
	if err := os.WriteFile(path, []byte("not a key"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := New(nil, Limits{}, path); err == nil {
		t.Error("a damaged key file must be reported, not silently replaced")
	}
}
