// @file managed_start_test.go
// @description Tests the managed start: leftover superusers go, only dbadmin stays, no installer superuser or link, OTP and OAuth2 are off on users; standalone keeps its superuser.
package server

import (
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"

	"drift/internal/accounts"
	"drift/internal/config"
	"drift/internal/testutil"
)

func addSuperuser(t *testing.T, app core.App, email string) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	r := core.NewRecord(col)
	r.SetEmail(email)
	r.SetPassword("a long enough password")
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}
}

func superuserEmails(t *testing.T, app core.App) []string {
	t.Helper()
	all, err := app.FindAllRecords(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, r := range all {
		out = append(out, r.Email())
	}
	return out
}

// startWith starts a server whose database already holds what an earlier standalone run left: the owner's mirror
// superuser, a leftover installer superuser, a dbadmin when withDBAdmin, and OTP and OAuth2 switched on for users.
// The seed runs before everything else bound to OnServe (a second start of the same app would start the jobs twice).
func startWith(t *testing.T, cfg config.Config, withDBAdmin bool, installer *func(core.App, *core.Record, string) error) *testutil.Server {
	t.Helper()
	return newTestServerWith(t, cfg, func(app *tests.TestApp) {
		app.OnServe().Bind(&hook.Handler[*core.ServeEvent]{Id: "seed-left-overs", Priority: -1000, Func: func(se *core.ServeEvent) error {
			addSuperuser(t, se.App, "jelle@example.com")
			addSuperuser(t, se.App, core.DefaultInstallerEmail)
			if withDBAdmin {
				if _, err := accounts.SetDBAdmin(se.App, "a long enough password"); err != nil {
					return err
				}
			}
			col, err := se.App.FindCollectionByNameOrId("users")
			if err != nil {
				return err
			}
			col.OTP.Enabled, col.OAuth2.Enabled = true, true
			if err := se.App.Save(col); err != nil {
				return err
			}
			return se.Next()
		}})
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			err := se.Next()
			*installer = se.InstallerFunc
			return err
		})
	})
}

func TestManagedStartRemovesEveryOtherSuperuser(t *testing.T) {
	installer := func(core.App, *core.Record, string) error { return nil }
	s := startWith(t, config.Config{YardURL: suiteYard, SuiteSecret: suiteSecret}, false, &installer)
	if got := superuserEmails(t, s.App); len(got) != 0 {
		t.Fatalf("superusers after a managed start: %v, want none", got)
	}
	if installer != nil {
		t.Error("a managed start leaves PocketBase's installer func set: it would make __pbinstaller@example.com and print a /_/ link")
	}
}

func TestManagedStartKeepsOnlyTheDatabaseAdmin(t *testing.T) {
	var installer func(core.App, *core.Record, string) error
	s := startWith(t, config.Config{YardURL: suiteYard, SuiteSecret: suiteSecret}, true, &installer)
	if got := superuserEmails(t, s.App); len(got) != 1 || got[0] != accounts.DBAdminEmail {
		t.Fatalf("superusers after a managed start with dbadmin on: %v, want only %s", got, accounts.DBAdminEmail)
	}
}

func TestStandaloneStartKeepsItsSuperuser(t *testing.T) {
	var installer func(core.App, *core.Record, string) error
	s := startWith(t, config.Config{}, false, &installer)
	if got := superuserEmails(t, s.App); len(got) != 2 {
		t.Fatalf("standalone superusers: %v, want the seeded ones untouched", got)
	}
	if installer == nil {
		t.Error("standalone lost its installer hint")
	}
	col, _ := s.App.FindCollectionByNameOrId("users")
	if !col.OTP.Enabled {
		t.Error("standalone start switched OTP off")
	}
}

func TestManagedStartTurnsOffOTPAndOAuth2(t *testing.T) {
	var installer func(core.App, *core.Record, string) error
	s := startWith(t, config.Config{YardURL: suiteYard, SuiteSecret: suiteSecret}, false, &installer)
	col, _ := s.App.FindCollectionByNameOrId("users")
	if col.OTP.Enabled || col.OAuth2.Enabled {
		t.Fatalf("after a managed start: otp %v, oauth2 %v, want both off", col.OTP.Enabled, col.OAuth2.Enabled)
	}
	for _, url := range []string{"/api/collections/users/request-otp", "/api/collections/users/auth-with-otp", "/api/collections/users/auth-with-oauth2"} {
		rec := s.Do(testutil.Request{Method: http.MethodPost, URL: url, Body: `{"email":"jelle@example.com","otpId":"x","password":"x","provider":"google","code":"x","codeVerifier":"x","redirectURL":"https://a.b"}`, RemoteAddr: "198.51.100.2:1"})
		if rec.Code == http.StatusOK || rec.Code == http.StatusNoContent {
			t.Errorf("%s: %d, want a refusal", url, rec.Code)
		}
	}
}
