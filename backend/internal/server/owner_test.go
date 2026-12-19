// @file owner_test.go
// @description Tests the owner and its superuser through the wired server: sign-up order, no way to set `owner` through the API, the claim and settings password change reaching the superuser, DRIFT_ADMIN_* only on an empty database (the variables create the owner, and the mirror creates the superuser), and 404 for password reset by e-mail.
package server

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/accounts"
	"drift/internal/config"
	"drift/internal/testutil"
)

func signUp(t *testing.T, s *testutil.Server, email string, extra string) string {
	t.Helper()
	body := fmt.Sprintf(`{"email":%q,"password":"password1234","passwordConfirm":"password1234"%s}`, email, extra)
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Body: body})
	if rec.Code != http.StatusOK {
		t.Fatalf("sign up %s: %d %s", email, rec.Code, rec.Body)
	}
	return decode(t, rec)["id"].(string)
}

// makeOwner saves the first user on the server (the owner); sign-up is refused until there is one.
func makeOwner(t *testing.T, s *testutil.Server, email string) string {
	t.Helper()
	return testutil.CreateUser(t, s.App, email).Id
}

func ownerFlag(t *testing.T, s *testutil.Server, id string) bool {
	t.Helper()
	r, err := s.App.FindRecordById("users", id)
	if err != nil {
		t.Fatal(err)
	}
	return r.GetBool("owner")
}

func superuserLogin(s *testutil.Server, email, password string) int {
	body := fmt.Sprintf(`{"identity":%q,"password":%q}`, email, password)
	return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/_superusers/auth-with-password", Body: body}).Code
}

func TestFirstSignUpIsTheOwnerAndNobodyCanSetTheFlag(t *testing.T) {
	s := newTestServer(t, config.Config{})
	first := makeOwner(t, s, "first@example.com")
	second := signUp(t, s, "second@example.com", `,"owner":true`)
	if !ownerFlag(t, s, first) || ownerFlag(t, s, second) {
		t.Fatal("the first sign-up must be the owner, the second must not, even when it asks")
	}
	login := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-with-password", Body: `{"identity":"second@example.com","password":"password1234"}`})
	tok := decode(t, login)["token"].(string)
	for _, c := range []struct{ id, val string }{{second, "true"}, {first, "false"}} {
		rec := s.Do(testutil.Request{Method: http.MethodPatch, URL: "/api/collections/users/records/" + c.id, Token: tok, Body: `{"owner":` + c.val + `}`})
		if rec.Code != http.StatusOK && rec.Code != http.StatusNotFound && rec.Code != http.StatusForbidden {
			t.Fatalf("patch owner: %d", rec.Code)
		}
	}
	login = s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-with-password", Body: `{"identity":"second@example.com","password":"password1234"}`})
	if body := login.Body.String(); strings.Contains(body, `"owner"`) {
		t.Errorf("owner is readable through the API: %s", body)
	}
	if ownerFlag(t, s, second) || !ownerFlag(t, s, first) {
		t.Fatal("the owner flag moved through the API")
	}
}

func TestClaimUserIsTheOwnerWithASuperuser(t *testing.T) {
	s := claimServer(t, claimToken)
	acceptLink(t, s, claimToken, claimBody)
	owner, err := accounts.FindOwner(s.App)
	if err != nil || owner.Email() != "jelle@example.com" {
		t.Fatalf("owner = %v, %v", owner, err)
	}
	if code := superuserLogin(s, "jelle@example.com", "a long enough password"); code != http.StatusOK {
		t.Fatalf("the owner's superuser cannot sign in with the claim password: %d", code)
	}
}

func TestChangingOwnPasswordInSettingsMovesTheOwnerSuperuser(t *testing.T) {
	s := newTestServer(t, config.Config{})
	ownerID := makeOwner(t, s, "owner@example.com")
	otherID := signUp(t, s, "other@example.com", "")
	change := func(id, email, old string) int {
		login := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-with-password", Body: fmt.Sprintf(`{"identity":%q,"password":%q}`, email, old)})
		if login.Code != http.StatusOK {
			t.Fatalf("sign in %s: %d", email, login.Code)
		}
		tok := decode(t, login)["token"].(string)
		body := fmt.Sprintf(`{"oldPassword":%q,"password":"a new password","passwordConfirm":"a new password"}`, old)
		return s.Do(testutil.Request{Method: http.MethodPatch, URL: "/api/collections/users/records/" + id, Token: tok, Body: body, RemoteAddr: "192.0.2.9"}).Code
	}
	if code := change(otherID, "other@example.com", "password1234"); code != http.StatusOK {
		t.Fatalf("a user changing their own password: %d", code)
	}
	if code := superuserLogin(s, "owner@example.com", "a new password"); code == http.StatusOK {
		t.Fatal("a non-owner's change reached the owner's superuser")
	}
	if code := change(ownerID, "owner@example.com", "password1234"); code != http.StatusOK {
		t.Fatalf("the owner changing their own password: %d", code)
	}
	if code := superuserLogin(s, "owner@example.com", "a new password"); code != http.StatusOK {
		t.Fatalf("the superuser did not follow: %d", code)
	}
	if code := superuserLogin(s, "owner@example.com", "password1234"); code == http.StatusOK {
		t.Fatal("the old password still opens the superuser")
	}
}

func TestAdminVariablesCreateTheOwnerOnAnEmptyDatabaseOnly(t *testing.T) {
	s := newTestServer(t, config.Config{})
	cfg := config.Config{AdminEmail: "admin@example.com", AdminPassword: "password1234"}
	for i := 0; i < 2; i++ {
		if err := accounts.CreateOwnerFromEnv(s.App, cfg, s.App.Logger()); err != nil {
			t.Fatal(err)
		}
	}
	if code := superuserLogin(s, "admin@example.com", "password1234"); code != http.StatusOK {
		t.Fatalf("the owner's superuser from DRIFT_ADMIN_*: %d", code)
	}
	all, _ := s.App.FindAllRecords(core.CollectionNameSuperusers)
	if len(all) != 1 {
		t.Fatalf("superusers = %d, want 1", len(all))
	}
}

func TestPasswordResetByEmailIsGone(t *testing.T) {
	s := newTestServer(t, config.Config{})
	makeOwner(t, s, "owner@example.com")
	for _, col := range []string{"users", "_superusers"} {
		for _, action := range []string{"request-password-reset", "confirm-password-reset"} {
			rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/" + col + "/" + action, Body: `{"email":"owner@example.com","token":"x","password":"password1234","passwordConfirm":"password1234"}`})
			if rec.Code != http.StatusNotFound {
				t.Errorf("%s %s: %d, want 404", col, action, rec.Code)
			}
		}
	}
}
