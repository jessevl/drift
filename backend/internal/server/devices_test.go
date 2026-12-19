// @file devices_test.go
// @description Devices through the wired server: the public routes survive a stale token, a device secret opens a session but not WebDAV, a dav password never opens a session, revoking stops both, managed (Yard) mode keeps sessions open to linked devices while password sign-in answers 403, a disabled Yard person's devices stop, and the real rate limits answer 429.
// Used by: make check (go test ./internal/server).
package server

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"drift/internal/config"
	"drift/internal/testutil"
)

// linkDevice makes a grant as the token's owner and claims it, like a phone, and returns the device secret.
func linkDevice(t *testing.T, s *testutil.Server, token, name, addr string) string {
	t.Helper()
	g := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/grants", Token: token, Body: `{}`, RemoteAddr: addr})
	if g.Code != http.StatusOK {
		t.Fatalf("grant = %d %s", g.Code, g.Body.String())
	}
	code := decode(t, g)["code"].(string)
	c := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/claim", Body: fmt.Sprintf(`{"code":%q,"name":%q}`, code, name), RemoteAddr: addr})
	if c.Code != http.StatusOK {
		t.Fatalf("claim = %d %s", c.Code, c.Body.String())
	}
	return decode(t, c)["device"].(string)
}

func deviceSession(s *testutil.Server, device, addr string) int {
	return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/session", Body: fmt.Sprintf(`{"device":%q}`, device), RemoteAddr: addr}).Code
}

func basic(user, pass string) map[string]string {
	return map[string]string{"Authorization": "Basic " + base64.StdEncoding.EncodeToString([]byte(user+":"+pass))}
}

func personalWorkspace(t *testing.T, s *testutil.Server, email string) string {
	t.Helper()
	var id string
	err := s.App.DB().NewQuery(`SELECT w.id FROM workspaces w JOIN workspace_members m ON m.workspace = w.id JOIN users u ON u.id = m.user
		WHERE u.email = {:e} AND w.isPersonal = 1`).Bind(map[string]any{"e": email}).Row(&id)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestDeviceRoutesIgnoreAStaleToken(t *testing.T) {
	s := newTestServer(t, config.Config{})
	user := testutil.CreateUser(t, s.App, "ann@example.com")
	device := linkDevice(t, s, testutil.Token(t, user), "Pixel", "198.51.100.1:1")
	stale := map[string]string{"Authorization": "Bearer eyJhbGciOiJIUzI1NiJ9.e30.bogus"}
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/session", Body: fmt.Sprintf(`{"device":%q}`, device), Headers: stale, RemoteAddr: "198.51.100.1:2"})
	if rec.Code != http.StatusOK {
		t.Errorf("session with an expired token in the header = %d %s, want 200", rec.Code, rec.Body.String())
	}
	g := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/grants", Token: testutil.Token(t, user), Body: `{}`, RemoteAddr: "198.51.100.1:3"})
	code := decode(t, g)["code"].(string)
	rec = s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/claim", Body: fmt.Sprintf(`{"code":%q,"name":"Second"}`, code), Headers: stale, RemoteAddr: "198.51.100.1:4"})
	if rec.Code != http.StatusOK {
		t.Errorf("claim with an expired token in the header = %d %s, want 200", rec.Code, rec.Body.String())
	}
}

func TestADeviceSecretDoesNotWorkForWebDAVAndRevokingStopsTheSession(t *testing.T) {
	s := newTestServer(t, config.Config{})
	ann := testutil.CreateUser(t, s.App, "ann@example.com")
	tok := testutil.Token(t, ann)
	ws := personalWorkspace(t, s, "ann@example.com")
	device := linkDevice(t, s, tok, "Pixel", "198.51.100.2:1")
	dav := func(user, pass string) int {
		h := basic(user, pass)
		h["Depth"] = "0"
		return s.Do(testutil.Request{Method: "PROPFIND", URL: "/dav/" + ws + "/", Headers: h, RemoteAddr: "198.51.100.2:2"}).Code
	}
	if c := dav("ann@example.com", device); c != http.StatusUnauthorized {
		t.Fatalf("WebDAV with a device secret = %d, want 401: it is for sessions only", c)
	}
	if c := dav("ann@example.com", device+"x"); c != http.StatusUnauthorized {
		t.Errorf("WebDAV with a wrong secret = %d, want 401", c)
	}

	// A dav password opens WebDAV but never a session.
	pw := decode(t, s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/app-passwords", Token: tok, Body: `{"name":"Laptop"}`}))["password"].(string)
	if c := dav("ann@example.com", pw); c != http.StatusMultiStatus {
		t.Errorf("WebDAV with a dav password = %d, want 207", c)
	}
	if c := deviceSession(s, pw, "198.51.100.2:3"); c != http.StatusUnauthorized {
		t.Errorf("session with a dav password = %d, want 401", c)
	}
	if c := deviceSession(s, device, "198.51.100.2:4"); c != http.StatusOK {
		t.Fatalf("session = %d", c)
	}

	id, _, _ := strings.Cut(device, ".")
	if rec := s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + id, Token: tok}); rec.Code != http.StatusNoContent {
		t.Fatalf("revoke = %d", rec.Code)
	}
	if c := dav("ann@example.com", device); c != http.StatusUnauthorized {
		t.Errorf("WebDAV after revoke = %d, want 401", c)
	}
	if c := dav("ann@example.com", pw); c != http.StatusMultiStatus {
		t.Errorf("WebDAV with the dav password after the device is revoked = %d, want 207", c)
	}
	if c := deviceSession(s, device, "198.51.100.2:5"); c != http.StatusUnauthorized {
		t.Errorf("session after revoke = %d, want 401", c)
	}
}

func TestDevicesUnderYardKeepWorkingUntilThePersonIsDisabled(t *testing.T) {
	s := managedServer(t)
	if rec := put(t, s, "sanne1", `{"name":"Sanne","email":"sanne@example.com","role":"member","enabled":true}`); rec.Code != 200 {
		t.Fatalf("create person: %d %s", rec.Code, rec.Body)
	}
	sanne, err := s.App.FindAuthRecordByEmail("users", "sanne@example.com")
	if err != nil {
		t.Fatal(err)
	}
	// A person signed in with Yard links a phone: grants work for their (Yard) session.
	device := linkDevice(t, s, testutil.Token(t, sanne), "Sanne's Pixel", "198.51.100.3:1")

	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-with-password", Body: `{"identity":"sanne@example.com","password":"password1234"}`, RemoteAddr: "198.51.100.3:2"})
	if rec.Code != http.StatusForbidden {
		t.Errorf("password sign-in under Yard = %d, want 403", rec.Code)
	}
	ses := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/session", Body: fmt.Sprintf(`{"device":%q}`, device), RemoteAddr: "198.51.100.3:3"})
	if ses.Code != http.StatusOK {
		t.Fatalf("session under Yard = %d %s: a device linked by a signed-in person must not need Yard", ses.Code, ses.Body.String())
	}
	token := decode(t, ses)["token"].(string)
	if me := s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/suite/me", Token: token}); me.Code != http.StatusOK {
		t.Errorf("the session token does not work under Yard: %d", me.Code)
	}

	put(t, s, "sanne1", `{"name":"Sanne","email":"sanne@example.com","role":"member","enabled":false}`)
	if c := deviceSession(s, device, "198.51.100.3:4"); c != http.StatusUnauthorized {
		t.Errorf("session of a disabled person = %d, want 401", c)
	}
	if me := s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/suite/me", Token: token}); me.Code == http.StatusOK {
		t.Error("the token of a disabled person still works")
	}
	// Enabled again: the device is the same one and works again.
	put(t, s, "sanne1", `{"name":"Sanne","email":"sanne@example.com","role":"member","enabled":true}`)
	if c := deviceSession(s, device, "198.51.100.3:5"); c != http.StatusOK {
		t.Errorf("session after re-enabling = %d, want 200", c)
	}
}

func TestDeviceRoutesAreRateLimitedByTheServer(t *testing.T) {
	s := newTestServer(t, config.Config{})
	// Claim: deviceClaimIPPerMinute attempts, then 429, per address.
	claim := func(addr string) int {
		return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/claim", Body: `{"code":"` + strings.Repeat("C", 43) + `","name":"x"}`, RemoteAddr: addr}).Code
	}
	for i := 0; i < deviceClaimIPPerMinute; i++ {
		if c := claim("203.0.113.50:1"); c != http.StatusBadRequest {
			t.Fatalf("claim %d = %d, want 400", i+1, c)
		}
	}
	if c := claim("203.0.113.50:2"); c != http.StatusTooManyRequests {
		t.Errorf("claim over the limit = %d, want 429", c)
	}
	if c := claim("203.0.113.51:1"); c != http.StatusBadRequest {
		t.Errorf("another address = %d, want its own budget", c)
	}
	// Session: per device id first (10 per five minutes), the address allows more.
	for i := 0; i < deviceSessionIDPerFiveMin; i++ {
		if c := deviceSession(s, "someid.secret", "203.0.113.52:1"); c != http.StatusUnauthorized {
			t.Fatalf("session %d = %d, want 401", i+1, c)
		}
	}
	if c := deviceSession(s, "someid.secret", "203.0.113.52:2"); c != http.StatusTooManyRequests {
		t.Errorf("session over the per-device limit = %d, want 429", c)
	}
	for i := 0; i < deviceSessionIPPerMinute; i++ {
		deviceSession(s, fmt.Sprintf("id%d.secret", i), "203.0.113.53:1")
	}
	if c := deviceSession(s, "yetanother.secret", "203.0.113.53:2"); c != http.StatusTooManyRequests {
		t.Errorf("session over the per-address limit = %d, want 429", c)
	}
}

func TestLinkDevicePageIsNotFramable(t *testing.T) {
	s := newTestServer(t, config.Config{})
	rec := s.Do(testutil.Request{Method: http.MethodGet, URL: "/link-device?challenge=x&return=drift://link"})
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /link-device = %d", rec.Code)
	}
	if got := rec.Header().Get("X-Frame-Options"); got != "SAMEORIGIN" {
		t.Errorf("X-Frame-Options = %q", got)
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-ancestors 'self'") {
		t.Errorf("CSP lacks frame-ancestors 'self': %q", csp)
	}
}
