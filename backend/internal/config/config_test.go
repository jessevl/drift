// @file config_test.go
// @description Tests environment parsing for the DRIFT_* variables.
package config

import (
	"strings"
	"testing"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoadDefaults(t *testing.T) {
	cfg := Load(env(nil))
	if cfg != (Config{JobWorkers: 2, RegistrationClosed: true}) {
		t.Fatalf("empty environment should give the defaults, got %+v", cfg)
	}
}

func TestLoadReadsDriftVariables(t *testing.T) {
	cfg := Load(env(map[string]string{
		"DRIFT_DEV":                  "true",
		"DRIFT_REGISTRATION_CLOSED":  "1",
		"DRIFT_SERVER_NAME":          " drift.home ",
		"DRIFT_ALLOW_ADMIN_UI":       "TRUE",
		"DRIFT_ADMIN_EMAIL":          " admin@example.com ",
		"DRIFT_ADMIN_PASSWORD":       "s3cret pass",
		"DRIFT_RESET_ADMIN_PASSWORD": " new pass ",
		"DRIFT_RESET_ADMIN_EMAIL":    " who@example.com ",
		"DRIFT_FRONTEND_DIR":         "/srv/dist",
		"DRIFT_JOB_WORKERS":          "4",
		"DRIFT_DEMO":                 "1",
		"DRIFT_DEMO_PASSWORD":        "demo pass",
	}))
	want := Config{
		Dev:                true,
		RegistrationClosed: true,
		ServerName:         "drift.home",
		AllowAdminUI:       true,
		AdminEmail:         "admin@example.com",
		AdminPassword:      "s3cret pass",
		ResetAdminPassword: " new pass ",
		ResetAdminEmail:    "who@example.com",
		FrontendDir:        "/srv/dist",
		JobWorkers:         4,
		Demo:               true,
		DemoPassword:       "demo pass",
	}
	if cfg != want {
		t.Fatalf("got %+v, want %+v", cfg, want)
	}
}

func TestLoadReadsTheLinkedFolders(t *testing.T) {
	cfg := Load(env(map[string]string{"DRIFT_LINKED": " media:/linked/media,books:/linked/books "}))
	if cfg.Linked != "media:/linked/media,books:/linked/books" {
		t.Fatalf("got %q", cfg.Linked)
	}
}

func TestLoadReadsThePublicURLAndContact(t *testing.T) {
	cfg := Load(env(map[string]string{"DRIFT_PUBLIC_URL": " https://drift.example.com/ ", "DRIFT_CONTACT": " admin@example.com "}))
	if cfg.PublicURL != "https://drift.example.com" || cfg.Contact != "admin@example.com" {
		t.Fatalf("got %q and %q", cfg.PublicURL, cfg.Contact)
	}
}

func TestLoadReadsTheWebDAVSettings(t *testing.T) {
	cfg := Load(env(map[string]string{"DRIFT_WEBDAV_RATE": "50", "DRIFT_WEBDAV_LOG": "1"}))
	if cfg.WebDAVRate != 50 || !cfg.WebDAVLog {
		t.Fatalf("got %+v", cfg)
	}
}

func TestLoadIgnoresPlanneerNames(t *testing.T) {
	cfg := Load(env(map[string]string{"PLANNEER_CLOSED_BETA": "true", "PB_ADMIN_EMAIL": "a@b.c"}))
	if cfg.AdminEmail != "" {
		t.Fatalf("legacy variables must not be read, got %+v", cfg)
	}
}

func TestRegistrationClosedByDefaultAndOpenedByFalse(t *testing.T) {
	for v, want := range map[string]bool{"": true, "true": true, "garbage": true, "false": false, "0": false} {
		if got := Load(env(map[string]string{"DRIFT_REGISTRATION_CLOSED": v})).RegistrationClosed; got != want {
			t.Errorf("DRIFT_REGISTRATION_CLOSED=%q: closed = %v, want %v", v, got, want)
		}
	}
}

func TestLoadRejectsGarbageBooleans(t *testing.T) {
	if Load(env(map[string]string{"DRIFT_DEV": "yes please"})).Dev {
		t.Fatal("unparseable boolean should be false")
	}
}

func TestJobWorkersFallsBackToTheDefault(t *testing.T) {
	for _, v := range []string{"", "0", "-3", "many", "2.5"} {
		if got := Load(env(map[string]string{"DRIFT_JOB_WORKERS": v})).JobWorkers; got != 2 {
			t.Errorf("DRIFT_JOB_WORKERS=%q gave %d", v, got)
		}
	}
}

// The document server's variables are not read; an install that still sets them is named, not refused.
func TestRemovedOfficeVariablesAreOnlyNamed(t *testing.T) {
	if got := Load(env(nil)).IgnoredEnv; got != "" {
		t.Fatalf("nothing set, got %q", got)
	}
	cfg := Load(env(map[string]string{"DRIFT_OFFICE_URL": "http://office/", "DRIFT_WOPI_HOST_URL": "http://drift:8090/", "DRIFT_OFFICE_SECRET": " "}))
	if cfg.IgnoredEnv != "DRIFT_OFFICE_URL,DRIFT_WOPI_HOST_URL" {
		t.Errorf("got %q", cfg.IgnoredEnv)
	}
	if err := cfg.Validate(); err != nil {
		t.Errorf("an install that still sets them must start: %v", err)
	}
}

func TestLoadSetupClaimVariables(t *testing.T) {
	cfg := Load(env(map[string]string{
		"DRIFT_SETUP_TOKEN":           " abc ",
		"DRIFT_TRUSTED_PROXY_HEADERS": "X-Forwarded-For, ,X-Real-IP",
	}))
	if cfg.SetupToken != "abc" {
		t.Fatalf("setup token %q", cfg.SetupToken)
	}
	if h := cfg.ProxyHeaders(); len(h) != 2 || h[0] != "X-Forwarded-For" || h[1] != "X-Real-IP" {
		t.Fatalf("proxy headers %v", h)
	}
	if len(Load(env(nil)).ProxyHeaders()) != 0 {
		t.Fatal("no headers by default")
	}
}

func TestLoadReadsThePackSettings(t *testing.T) {
	cfg := Load(env(map[string]string{"DRIFT_PACKS_DIR": " /srv/packs ", "DRIFT_PACKS_URL": " https://mirror.example/packs/ "}))
	if cfg.PacksDir != "/srv/packs" || cfg.PacksURL != "https://mirror.example/packs" {
		t.Errorf("got %q and %q", cfg.PacksDir, cfg.PacksURL)
	}
}

func TestSuiteAppsIsTrimmed(t *testing.T) {
	cfg := Load(func(k string) string {
		if k == "DRIFT_SUITE_APPS" {
			return " Yard=https://yard.home "
		}
		return ""
	})
	if cfg.SuiteApps != "Yard=https://yard.home" {
		t.Errorf("got %q", cfg.SuiteApps)
	}
}

func TestValidateRefusesYardMisconfiguration(t *testing.T) {
	good := strings.Repeat("ab", 32)
	for name, vars := range map[string]map[string]string{
		"url without secret": {"DRIFT_YARD_URL": "https://box.local"},
		"short secret":       {"DRIFT_YARD_URL": "https://box.local", "DRIFT_SUITE_SECRET": "abcd"},
		"non-hex secret":     {"DRIFT_YARD_URL": "https://box.local", "DRIFT_SUITE_SECRET": strings.Repeat("zz", 32)},
		"secret alone, bad":  {"DRIFT_SUITE_SECRET": "abcd"},
	} {
		if err := Load(env(vars)).Validate(); err == nil {
			t.Errorf("%s: accepted, the app would fall back to password sign-in", name)
		}
	}
	for _, vars := range []map[string]string{nil, {"DRIFT_YARD_URL": "https://box.local", "DRIFT_SUITE_SECRET": good}} {
		if err := Load(env(vars)).Validate(); err != nil {
			t.Errorf("%v: %v", vars, err)
		}
	}
}
