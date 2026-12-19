package server

import (
	"net/http"
	"testing"

	"drift/internal/testutil"
)

// staleToken is shaped like a PocketBase token but loads no account, like the one a browser keeps after a reinstall.
const staleToken = "eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IngiLCJ0eXBlIjoiYXV0aCJ9.x"

// A stale token must not turn the claim link and sign-in into 401s; a route that needs a session still answers 401.
func TestStaleTokenOnPublicRoutes(t *testing.T) {
	s := claimServer(t, claimToken)
	code, out := doClaim(t, s, claimToken, claimBody)
	if code != http.StatusOK {
		t.Fatalf("setup claim: %d", code)
	}
	secret := linkSecret(t, out)
	auth := map[string]string{"Authorization": staleToken}

	rec := s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/claim/" + secret, Headers: auth})
	if rec.Code != http.StatusOK {
		t.Fatalf("claim link with a stale token: %d %s, want 200", rec.Code, rec.Body.String())
	}
	rec = s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/claim/unknown-link", Headers: auth})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown claim link with a stale token: %d, want 404", rec.Code)
	}
	rec = s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/public/s/unknown-share", Headers: auth})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown share link with a stale token: %d, want 404", rec.Code)
	}
	rec = s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-with-password", Body: `{"identity":"nobody@example.com","password":"wrong-password"}`, Headers: auth})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("sign-in with a stale token: %d %s, want 400 (wrong password, not 401)", rec.Code, rec.Body.String())
	}
	rec = s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-refresh", Headers: auth})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("auth-refresh with a stale token: %d, want 401", rec.Code)
	}
}

func TestIsPublicPath(t *testing.T) {
	for p, want := range map[string]bool{
		"/api/claim/abc": true, "/api/public/s/abc": true, "/api/config": false, "/api/claim/abc/accept": true, "/api/claimx": false,
		"/api/collections/users/auth-with-password": true, "/api/collections/users/auth-refresh": false,
		"/api/collections/users/records": false, "/api/collections/users/records/auth-methods": false, "/api/v1/me": false,
	} {
		if got := isPublicPath(p); got != want {
			t.Errorf("isPublicPath(%q) = %v, want %v", p, got, want)
		}
	}
}
