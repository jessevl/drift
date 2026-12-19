// @file hooks_test.go
// @description Tests the registration restriction with registration open, closed, and closed with a superuser.
package auth_test

import (
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/auth"
	"drift/internal/config"
	"drift/internal/testutil"
)

const signupBody = `{"email":"new@example.com","password":"password1234","passwordConfirm":"password1234"}`

func newServer(t *testing.T, cfg config.Config) *testutil.Server {
	return testutil.NewServer(t, func(app *tests.TestApp) { auth.RegisterHooks(app, cfg) })
}

func signup(s *testutil.Server, token string) *http.Response {
	return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Token: token, Body: signupBody}).Result()
}

func TestRegistrationOpen(t *testing.T) {
	s := newServer(t, config.Config{})
	makeOwner(t, s)
	if res := signup(s, ""); res.StatusCode != http.StatusOK {
		t.Fatalf("signup with registration open: status %d", res.StatusCode)
	}
}

// makeOwner gives the server its owner; until there is one no sign-up is served.
func makeOwner(t *testing.T, s *testutil.Server) {
	t.Helper()
	testutil.CreateUser(t, s.App, "owner@example.com")
	if _, err := s.App.DB().NewQuery(`UPDATE users SET owner = 1`).Execute(); err != nil {
		t.Fatal(err)
	}
}

func TestSignupRefusedBeforeTheOwnerExists(t *testing.T) {
	s := newServer(t, config.Config{})
	if res := signup(s, ""); res.StatusCode != http.StatusForbidden {
		t.Fatalf("signup without an owner: status %d, want 403", res.StatusCode)
	}
}

func TestRegistrationClosedBlocksSignup(t *testing.T) {
	s := newServer(t, config.Config{RegistrationClosed: true})
	if res := signup(s, ""); res.StatusCode != http.StatusForbidden {
		t.Fatalf("signup with registration closed: status %d, want 403", res.StatusCode)
	}
	if _, err := s.App.FindAuthRecordByEmail("users", "new@example.com"); err == nil {
		t.Fatal("the user was created despite the restriction")
	}
}

func TestRegistrationClosedAllowsSuperusers(t *testing.T) {
	s := newServer(t, config.Config{RegistrationClosed: true})

	superusers, err := s.App.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	su := core.NewRecord(superusers)
	su.SetEmail("root@example.com")
	su.SetPassword("password1234")
	if err := s.App.Save(su); err != nil {
		t.Fatal(err)
	}

	if res := signup(s, testutil.Token(t, su)); res.StatusCode != http.StatusOK {
		t.Fatalf("superuser creating a user: status %d", res.StatusCode)
	}
}
