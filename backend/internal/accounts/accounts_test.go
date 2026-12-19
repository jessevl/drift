// @file accounts_test.go
// @description Tests DRIFT_ADMIN_* creation, DRIFT_RESET_ADMIN_* and the time-zone check against a temporary PocketBase app. The owner hook, the superuser mirror and EnsureOwnerSuperuser are tested in Frameer's Go kit (go/accounts).
package accounts_test

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/accounts"
	"drift/internal/config"
	"drift/internal/testutil"
)

func newApp(t *testing.T) *tests.TestApp {
	t.Helper()
	app := testutil.NewApp(t)
	accounts.RegisterHooks(app, false)
	return app
}

func newUser(t *testing.T, app core.App, email, password string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	u := core.NewRecord(col)
	u.SetEmail(email)
	u.SetPassword(password)
	u.SetVerified(true)
	if err := app.Save(u); err != nil {
		t.Fatalf("create %s: %v", email, err)
	}
	return u
}

func superusers(t *testing.T, app core.App) []*core.Record {
	t.Helper()
	all, err := app.FindAllRecords(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	return all
}

func superuser(t *testing.T, app core.App, email string) *core.Record {
	t.Helper()
	r, err := app.FindAuthRecordByEmail(core.CollectionNameSuperusers, email)
	if err != nil {
		t.Fatalf("no superuser %s: %v", email, err)
	}
	return r
}

func TestCreateOwnerFromEnv(t *testing.T) {
	cfg := config.Config{AdminEmail: "jane.doe@example.com", AdminPassword: "password1234"}
	log := slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))

	t.Run("empty database", func(t *testing.T) {
		app := newApp(t)
		for i := 0; i < 2; i++ { // the second call finds a user and does nothing
			if err := accounts.CreateOwnerFromEnv(app, cfg, log); err != nil {
				t.Fatal(err)
			}
		}
		owner, err := accounts.FindOwner(app)
		if err != nil || owner.Email() != "jane.doe@example.com" || !owner.Verified() || owner.GetString("name") != "jane.doe" {
			t.Fatalf("owner = %v, %v", owner, err)
		}
		if !superuser(t, app, "jane.doe@example.com").ValidatePassword("password1234") {
			t.Error("the owner's superuser cannot sign in with the variable's password")
		}
	})
	t.Run("database with users", func(t *testing.T) {
		app := newApp(t)
		newUser(t, app, "existing@example.com", "password1234")
		if err := accounts.CreateOwnerFromEnv(app, cfg, log); err != nil {
			t.Fatal(err)
		}
		if _, err := app.FindAuthRecordByEmail("users", cfg.AdminEmail); err == nil {
			t.Error("a user was created on a database that has users")
		}
		for _, su := range superusers(t, app) {
			if su.Email() == cfg.AdminEmail {
				t.Error("a superuser was created for the variable on a database that has users")
			}
		}
	})
	t.Run("setup token set", func(t *testing.T) {
		app := newApp(t)
		withToken := cfg
		withToken.SetupToken = "token"
		var buf bytes.Buffer
		if err := accounts.CreateOwnerFromEnv(app, withToken, slog.New(slog.NewTextHandler(&buf, nil))); err != nil {
			t.Fatal(err)
		}
		if _, err := accounts.FindOwner(app); err == nil {
			t.Error("an owner was created although Yard's setup creates it")
		}
		if !strings.Contains(buf.String(), "DRIFT_SETUP_TOKEN") {
			t.Errorf("no log line says why: %q", buf.String())
		}
	})
	t.Run("one variable only", func(t *testing.T) {
		app := newApp(t)
		if err := accounts.CreateOwnerFromEnv(app, config.Config{AdminEmail: "half@example.com"}, log); err != nil {
			t.Fatal(err)
		}
		if _, err := accounts.FindOwner(app); err == nil {
			t.Error("an owner was created without a password")
		}
	})
}

func logger() (*slog.Logger, *bytes.Buffer) {
	var buf bytes.Buffer
	return slog.New(slog.NewTextHandler(&buf, nil)), &buf
}

func TestResetPassword(t *testing.T) {
	const secret = "brand new secret"
	reset := func(email string) config.Config {
		return config.Config{ResetAdminPassword: secret, ResetAdminEmail: email}
	}

	t.Run("owner by default, superuser follows, sessions end, claim spent, value never logged", func(t *testing.T) {
		app := newApp(t)
		owner := newUser(t, app, "owner@example.com", "password1234")
		oldKey := owner.TokenKey()
		if _, err := app.DB().NewQuery(`INSERT INTO setup_claims (tokenHash, userId, expiresAt) VALUES ('h', {:u}, 9999999999)`).Bind(map[string]any{"u": owner.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		log, buf := logger()
		if err := accounts.ResetPassword(app, reset(""), log, false); err != nil {
			t.Fatal(err)
		}
		fresh, _ := app.FindRecordById("users", owner.Id)
		if !fresh.ValidatePassword(secret) || fresh.TokenKey() == oldKey {
			t.Error("password not set or sessions not ended")
		}
		if !superuser(t, app, "owner@example.com").ValidatePassword(secret) {
			t.Error("the superuser did not follow")
		}
		var open int
		if err := app.DB().NewQuery(`SELECT COUNT(*) FROM setup_claims WHERE usedAt = 0`).Row(&open); err != nil || open != 0 {
			t.Errorf("open claims = %d (%v), want 0", open, err)
		}
		if strings.Contains(buf.String(), secret) {
			t.Errorf("the password is in the log: %s", buf.String())
		}
		if !strings.Contains(buf.String(), "remove it from the environment now") || !strings.Contains(buf.String(), "owner@example.com") {
			t.Errorf("warning missing: %s", buf.String())
		}
	})
	t.Run("managed: sets the database admin, creating it, and leaves the owner and the mirror alone", func(t *testing.T) {
		app := testutil.NewApp(t)
		accounts.RegisterHooks(app, true)
		owner := newUser(t, app, "owner@example.com", "password1234")
		if n, _ := app.CountRecords(core.CollectionNameSuperusers); n != 0 {
			t.Fatalf("%d superusers after a managed owner was made, want none", n)
		}
		log, buf := logger()
		if err := accounts.ResetPassword(app, reset(""), log, true); err != nil {
			t.Fatal(err)
		}
		if !superuser(t, app, accounts.DBAdminEmail).ValidatePassword(secret) {
			t.Error("the database admin has no new password")
		}
		fresh, _ := app.FindRecordById("users", owner.Id)
		if fresh.ValidatePassword(secret) || !fresh.ValidatePassword("password1234") {
			t.Error("the owner's password changed")
		}
		if strings.Contains(buf.String(), secret) {
			t.Errorf("the password is in the log: %s", buf.String())
		}
	})
	t.Run("named user who is not the owner leaves the superuser alone", func(t *testing.T) {
		app := newApp(t)
		newUser(t, app, "owner@example.com", "password1234")
		other := newUser(t, app, "other@example.com", "password1234")
		log, _ := logger()
		if err := accounts.ResetPassword(app, reset("other@example.com"), log, false); err != nil {
			t.Fatal(err)
		}
		fresh, _ := app.FindRecordById("users", other.Id)
		if !fresh.ValidatePassword(secret) {
			t.Error("the named user's password was not set")
		}
		if !superuser(t, app, "owner@example.com").ValidatePassword("password1234") {
			t.Error("the owner's superuser changed")
		}
	})
	t.Run("too short", func(t *testing.T) {
		app := newApp(t)
		owner := newUser(t, app, "owner@example.com", "password1234")
		log, buf := logger()
		if err := accounts.ResetPassword(app, config.Config{ResetAdminPassword: "short"}, log, false); err != nil {
			t.Fatal(err)
		}
		fresh, _ := app.FindRecordById("users", owner.Id)
		if !fresh.ValidatePassword("password1234") || !strings.Contains(buf.String(), "shorter than 8") {
			t.Errorf("a short password changed something or was not reported: %s", buf.String())
		}
		if strings.Contains(buf.String(), "short\"") || strings.Contains(buf.String(), "=short") {
			t.Error("the value is in the log")
		}
	})
	t.Run("too long in bytes", func(t *testing.T) {
		for name, pw := range map[string]string{"ascii": strings.Repeat("a", 72), "multibyte": strings.Repeat("é", 36)} {
			app := newApp(t)
			owner := newUser(t, app, "owner@example.com", "password1234")
			log, buf := logger()
			if err := accounts.ResetPassword(app, config.Config{ResetAdminPassword: pw}, log, false); err != nil {
				t.Fatalf("%s: %v (Drift must still start)", name, err)
			}
			fresh, _ := app.FindRecordById("users", owner.Id)
			if !fresh.ValidatePassword("password1234") || !strings.Contains(buf.String(), "71 bytes") || strings.Contains(buf.String(), pw) {
				t.Errorf("%s: changed something, did not name the limit or logged the value: %s", name, buf.String())
			}
		}
		app := newApp(t)
		owner := newUser(t, app, "owner@example.com", "password1234")
		log, _ := logger()
		if err := accounts.ResetPassword(app, config.Config{ResetAdminPassword: strings.Repeat("a", 71)}, log, false); err != nil {
			t.Fatal(err)
		}
		if fresh, _ := app.FindRecordById("users", owner.Id); !fresh.ValidatePassword(strings.Repeat("a", 71)) {
			t.Error("a 71-byte password was refused")
		}
	})
	t.Run("unknown e-mail and no owner change nothing", func(t *testing.T) {
		app := newApp(t)
		log, buf := logger()
		if err := accounts.ResetPassword(app, reset(""), log, false); err != nil || !strings.Contains(buf.String(), "no owner") {
			t.Fatalf("no owner: %v %s", err, buf.String())
		}
		owner := newUser(t, app, "owner@example.com", "password1234")
		log, buf = logger()
		if err := accounts.ResetPassword(app, reset("nobody@example.com"), log, false); err != nil || !strings.Contains(buf.String(), "no user has the e-mail") {
			t.Fatalf("unknown e-mail: %v %s", err, buf.String())
		}
		fresh, _ := app.FindRecordById("users", owner.Id)
		if !fresh.ValidatePassword("password1234") {
			t.Error("the owner's password changed although the e-mail matched nobody")
		}
	})
	t.Run("not set", func(t *testing.T) {
		app := newApp(t)
		log, buf := logger()
		if err := accounts.ResetPassword(app, config.Config{}, log, false); err != nil || buf.Len() != 0 {
			t.Fatalf("%v %s", err, buf.String())
		}
	})
}

func TestTimeZoneIsValidatedWhenSavedThroughTheAPI(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) { accounts.RegisterHooks(app, false) })
	user := testutil.CreateUser(t, s.App, "tz@example.com")
	token := testutil.Token(t, user)
	patch := func(zone string) int {
		rec := s.Do(testutil.Request{Method: "PATCH", URL: "/api/collections/users/records/" + user.Id, Token: token, Body: `{"timezone":"` + zone + `"}`})
		return rec.Code
	}
	for zone, want := range map[string]int{"Asia/Tokyo": 200, "": 200, "UTC": 200, "Mars/Olympus": 400, "Local": 400} {
		if got := patch(zone); got != want {
			t.Errorf("timezone %q: %d, want %d", zone, got, want)
		}
	}
}
