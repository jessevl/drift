// @file auth_test.go
// @description WebDAV authentication under PocketBase v0.42's rejectUnknownToken middleware: Basic credentials are the endpoint's own, a session token in the header is not one.
package webdav_test

import (
	"net/http"
	"testing"

	"drift/internal/config"
	"drift/internal/testutil"
)

func TestBasicAuthIsNotRejectedAsUnknownToken(t *testing.T) {
	e := newEnv(t, config.Config{})

	if r := e.do("PROPFIND", e.base+"/", "", "Depth", "0"); r.Status != http.StatusMultiStatus {
		t.Fatalf("valid app password: PROPFIND = %d, want 207", r.Status)
	}
	if r := e.do("PUT", e.base+"/a.txt", "hello"); r.Status/100 != 2 {
		t.Fatalf("valid app password: PUT = %d, want 2xx", r.Status)
	}
	if r := e.do("GET", e.base+"/a.txt", ""); r.Status != http.StatusOK || r.Body != "hello" {
		t.Fatalf("valid app password: GET = %d %q", r.Status, r.Body)
	}

	bad := e.doAs(e.email, "wrong-password", "PROPFIND", e.base+"/", "", "Depth", "0")
	if bad.Status != http.StatusUnauthorized {
		t.Fatalf("wrong app password = %d, want 401", bad.Status)
	}
	if bad.Header.Get("WWW-Authenticate") == "" {
		t.Error("401 from Drift's own check keeps the Basic challenge; PocketBase's middleware would have dropped it")
	}
	if r := e.doAs("", "", "PROPFIND", e.base+"/", "", "Depth", "0"); r.Status != http.StatusUnauthorized {
		t.Fatalf("no credentials = %d, want 401", r.Status)
	}
}

func TestSessionTokenIsNotAWebDAVCredential(t *testing.T) {
	e := newEnv(t, config.Config{})
	req, _ := http.NewRequest("PROPFIND", e.ts.URL+e.base+"/", nil)
	req.Header.Set("Authorization", "Bearer "+testutil.Token(t, e.user))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("session token on /dav = %d, want 401", res.StatusCode)
	}
}

func TestDisabledAccountsDevicePasswordsStopWorking(t *testing.T) {
	e := newEnv(t, config.Config{})
	if r := e.do("PROPFIND", e.base+"/", "", "Depth", "0"); r.Status != http.StatusMultiStatus {
		t.Fatalf("before disabling = %d, want 207", r.Status)
	}
	if _, err := e.s.App.DB().NewQuery(`UPDATE users SET disabled = 1 WHERE id = {:id}`).Bind(map[string]any{"id": e.user.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if r := e.do("PROPFIND", e.base+"/", "", "Depth", "0"); r.Status != http.StatusUnauthorized {
		t.Fatalf("disabled person's device password = %d, want 401", r.Status)
	}
}
