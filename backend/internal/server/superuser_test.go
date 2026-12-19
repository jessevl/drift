// @file superuser_test.go
// @description The database admin (PocketBase's superuser and /_/) answers only home, loopback and tailnet clients.
package server

import (
	"fmt"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/config"
	"drift/internal/testutil"
)

const adminMsg = "The database admin is only available from your home network."

func authBody(identity string) string {
	return fmt.Sprintf(`{"identity":%q,"password":"password1234"}`, identity)
}

func authFrom(s *testutil.Server, collection, identity, addr string, headers map[string]string) int {
	return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/" + collection + "/auth-with-password", Body: authBody(identity), RemoteAddr: addr, Headers: headers}).Code
}

func TestSuperuserOnlyFromHome(t *testing.T) {
	s := newTestServer(t, config.Config{AllowAdminUI: true, TrustedProxyHeaders: "X-Forwarded-For"})
	makeOwner(t, s, "owner@example.com")
	su := newSuperuser(t, s.App)

	for _, c := range []struct {
		addr string
		want int
	}{{"203.0.113.9:1", 403}, {"[2001:db8::1]:1", 403}, {"192.168.1.9:1", 200}, {"127.0.0.1:1", 200}, {"100.101.102.103:1", 200}} {
		if code := authFrom(s, "_superusers", "root@example.com", c.addr, nil); code != c.want {
			t.Errorf("superuser sign-in from %s: %d, want %d", c.addr, code, c.want)
		}
	}
	if rec := s.Do(testutil.Request{Method: "POST", URL: "/api/collections/_superusers/request-otp", Body: `{"email":"root@example.com"}`, RemoteAddr: "203.0.113.9:1"}); rec.Code != 403 {
		t.Errorf("superuser OTP from outside: %d", rec.Code)
	}

	// A superuser token minted at home does not work from outside.
	tok, err := su.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	pub := s.Do(testutil.Request{Method: "GET", URL: "/api/collections", Token: tok, RemoteAddr: "203.0.113.9:1"})
	if pub.Code != 403 || decode(t, pub)["message"] != adminMsg {
		t.Errorf("superuser token from outside: %d %s", pub.Code, pub.Body)
	}
	if rec := s.Do(testutil.Request{Method: "GET", URL: "/api/collections", Token: tok, RemoteAddr: "192.168.1.9:1"}); rec.Code != 200 {
		t.Errorf("superuser token at home: %d", rec.Code)
	}

	// The dashboard, even with DRIFT_ALLOW_ADMIN_UI.
	if rec := s.Do(testutil.Request{Method: "GET", URL: "/_/", RemoteAddr: "203.0.113.9:1"}); rec.Code != 403 {
		t.Errorf("/_/ from outside: %d", rec.Code)
	}
	if rec := s.Do(testutil.Request{Method: "GET", URL: "/_/", RemoteAddr: "192.168.1.9:1"}); rec.Code == 403 {
		t.Errorf("/_/ at home: %d", rec.Code)
	}

	// Normal users are unaffected from anywhere.
	if code := authFrom(s, "users", "owner@example.com", "203.0.113.9:1", nil); code != 200 {
		t.Errorf("user sign-in from outside: %d", code)
	}
	user, err := s.App.FindAuthRecordByEmail("users", "owner@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if rec := s.Do(testutil.Request{Method: "GET", URL: "/api/collections/users/records/" + user.Id, Token: testutil.Token(t, user), RemoteAddr: "203.0.113.9:1"}); rec.Code == 403 {
		t.Errorf("user token from outside: %d", rec.Code)
	}

	// Trusted proxy header: a public client behind the proxy is refused, a home client behind it is not.
	via := func(xff string) int {
		return s.Do(testutil.Request{Method: "GET", URL: "/api/collections", Token: tok, RemoteAddr: "127.0.0.1:1", Headers: map[string]string{"X-Forwarded-For": xff}}).Code
	}
	if c := via("203.0.113.9"); c != 403 {
		t.Errorf("superuser token via proxy, public client: %d", c)
	}
	if c := via("192.168.1.9"); c != 200 {
		t.Errorf("superuser token via proxy, home client: %d", c)
	}
}

func TestWithoutProxyHeadersForwardedForIsIgnored(t *testing.T) {
	s := newTestServer(t, config.Config{})
	var su *core.Record = newSuperuser(t, s.App)
	tok, _ := su.NewAuthToken()
	rec := s.Do(testutil.Request{Method: "GET", URL: "/api/collections", Token: tok, RemoteAddr: "203.0.113.9:1", Headers: map[string]string{"X-Forwarded-For": "192.168.1.9"}})
	if rec.Code != 403 {
		t.Errorf("forged X-Forwarded-For from a public peer: %d", rec.Code)
	}
}
