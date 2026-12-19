// @file token_auth_test.go
// @description Authorization handling under PocketBase v0.42's rejectUnknownToken middleware: an expired or foreign token in the header is a 401 everywhere except WebDAV, with WebDAV's own Basic check covered in internal/webdav/auth_test.go.
package server

import (
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"

	"drift/internal/config"
	"drift/internal/testutil"
)

func TestExpiredSessionTokenIsRejected(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) { Setup(app, config.Config{}, "test") })
	u := testutil.CreateUser(t, s.App, "tok@example.com")

	if r := s.Do(testutil.Request{Method: "GET", URL: "/api/workspaces", Token: testutil.Token(t, u)}); r.Code == http.StatusUnauthorized {
		t.Fatalf("valid session token = %d", r.Code)
	}
	expired, err := security.NewJWT(map[string]any{"id": u.Id, "type": "auth", "collectionId": u.Collection().Id},
		u.TokenKey()+u.Collection().AuthToken.Secret, -time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	for name, token := range map[string]string{"expired": expired, "garbage": "not-a-token", "basic": "Basic dTpw"} {
		for _, url := range []string{"/api/workspaces", "/api/config"} {
			if r := s.Do(testutil.Request{Method: "GET", URL: url, Token: token}); r.Code != http.StatusUnauthorized {
				t.Errorf("%s token on GET %s = %d, want 401", name, url, r.Code)
			}
		}
	}
}
