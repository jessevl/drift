// @file standalone_test.go
// @description The standalone first owner: an owner link printed at start, sign-up refused until the owner exists, the environment still creating the owner, and Yard's flow unchanged.
package server

import (
	"bytes"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"drift/internal/accounts"
	"drift/internal/config"
	"drift/internal/testutil"
)

var printedLink = regexp.MustCompile(`Open (\S+)(/claim/\S+) to create the owner`)

// startCapturing starts a server and returns what it printed about the owner link.
func startCapturing(t *testing.T, cfg config.Config) (*testutil.Server, string) {
	t.Helper()
	var out bytes.Buffer
	ownerLinkOut = &out
	t.Cleanup(func() { ownerLinkOut = discard{} })
	return newTestServer(t, cfg), out.String()
}

type discard struct{}

func (discard) Write(p []byte) (int, error) { return len(p), nil }

func acceptOwner(s *testutil.Server, path string, body string) *http.Response {
	return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api" + path + "/accept", Body: body}).Result()
}

func TestStandaloneStartPrintsAnOwnerLinkThatWorksOnce(t *testing.T) {
	s, out := startCapturing(t, config.Config{PublicURL: "https://drift.example.org"})
	m := printedLink.FindStringSubmatch(out)
	if m == nil || m[1] != "https://drift.example.org" {
		t.Fatalf("no owner link printed: %q", out)
	}
	path := m[2]

	// The page shows a link that creates the owner.
	show := decode(t, s.Get("/api"+path, ""))
	if show["createOwner"] != true {
		t.Fatalf("show: %v", show)
	}
	// Sign-up stays refused even with registration open.
	signup := `{"email":"new@example.com","password":"password1234","passwordConfirm":"password1234"}`
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Body: signup}); rec.Code != http.StatusForbidden {
		t.Fatalf("signup before the owner exists: %d", rec.Code)
	}
	if open := decode(t, s.Get("/api/config", ""))["registrationOpen"]; open != false {
		t.Fatalf("registrationOpen %v before the owner exists", open)
	}

	if res := acceptOwner(s, path, `{"email":"jelle@example.com","name":"Jelle","password":"a long enough password"}`); res.StatusCode != http.StatusOK {
		t.Fatalf("accept: %d", res.StatusCode)
	}
	owner, err := accounts.FindOwner(s.App)
	if err != nil || owner.Email() != "jelle@example.com" {
		t.Fatalf("owner = %v, %v", owner, err)
	}
	if code := superuserLogin(s, "jelle@example.com", "a long enough password"); code != http.StatusOK {
		t.Fatalf("owner superuser sign-in: %d", code)
	}
	// Standalone keeps one workspace, Personal: the shared household workspace is made only by Yard's claim.
	var personal, household int
	_ = s.App.DB().NewQuery(`SELECT COALESCE(SUM(isPersonal = 1), 0), COALESCE(SUM(isHousehold = 1), 0) FROM workspaces WHERE owner = {:o}`).Bind(map[string]any{"o": owner.Id}).Row(&personal, &household)
	if personal != 1 || household != 0 {
		t.Errorf("standalone owner has %d personal and %d household workspaces, want 1 and 0", personal, household)
	}
	// Once only.
	if res := acceptOwner(s, path, `{"email":"x@example.com","password":"another long password"}`); res.StatusCode != http.StatusNotFound {
		t.Fatalf("second use: %d, want 404", res.StatusCode)
	}
	if rec := s.Get("/api"+path, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("show after use: %d", rec.Code)
	}
}

func TestStandaloneOwnerLinkNeedsAValidEmail(t *testing.T) {
	s, out := startCapturing(t, config.Config{})
	m := printedLink.FindStringSubmatch(out)
	if m == nil || !strings.HasPrefix(m[1], "http://localhost:") {
		t.Fatalf("link %q", out)
	}
	if res := acceptOwner(s, m[2], `{"email":"nope","password":"a long enough password"}`); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad email: %d, want 400", res.StatusCode)
	}
	// The failed try did not spend the link.
	if res := acceptOwner(s, m[2], `{"email":"a@example.com","password":"a long enough password"}`); res.StatusCode != http.StatusOK {
		t.Fatalf("good try: %d", res.StatusCode)
	}
}

func TestStandaloneEveryStartGetsAFreshLinkAndTheOldOneDies(t *testing.T) {
	s, out := startCapturing(t, config.Config{})
	first := printedLink.FindStringSubmatch(out)[2]
	// What the next start does (Restart would start the job manager twice).
	var again bytes.Buffer
	ownerLinkOut = &again
	if err := printOwnerLink(s.App, config.Config{}, ":8090"); err != nil {
		t.Fatal(err)
	}
	second := printedLink.FindStringSubmatch(again.String())
	if second == nil || second[2] == first {
		t.Fatalf("restart printed %q after %q", again.String(), first)
	}
	if rec := s.Get("/api"+first, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("old link: %d, want 404", rec.Code)
	}
	if rec := s.Get("/api"+second[2], ""); rec.Code != http.StatusOK {
		t.Fatalf("new link: %d", rec.Code)
	}
}

func TestNoOwnerLinkWhenTheEnvironmentOrYardCreatesTheOwner(t *testing.T) {
	_, out := startCapturing(t, config.Config{AdminEmail: "root@example.com", AdminPassword: "a long enough password"})
	if out != "" {
		t.Fatalf("link printed although DRIFT_ADMIN_* creates the owner: %q", out)
	}
	_, out = startCapturing(t, config.Config{SetupToken: claimToken})
	if out != "" {
		t.Fatalf("link printed under Yard: %q", out)
	}
	s, _ := startCapturing(t, config.Config{AdminEmail: "root@example.com", AdminPassword: "a long enough password"})
	if _, err := accounts.FindOwner(s.App); err != nil {
		t.Fatalf("env owner: %v", err)
	}
}
