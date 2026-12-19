// @file uploads_test.go
// @description Tests that the upload endpoints are wired into the full server, behind sign-in, next to the SPA fallback, and that the default quota from the configuration is enforced.
package server

import (
	"net/http"
	"testing"

	"drift/internal/config"
	"drift/internal/testutil"
)

func TestUploadEndpointsNeedSignIn(t *testing.T) {
	s := newTestServer(t, config.Config{})
	for _, req := range []testutil.Request{
		{Method: http.MethodPost, URL: "/api/uploads/"},
		{Method: http.MethodPatch, URL: "/api/uploads/abc"},
		{Method: http.MethodPost, URL: "/api/uploads/batch"},
		{Method: http.MethodPost, URL: "/api/folders/ensure"},
	} {
		if rec := s.Do(req); rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s = %d, want 401", req.Method, req.URL, rec.Code)
		}
	}
	// The SPA fallback still answers page loads.
	if rec := s.Get("/drive", ""); rec.Code != http.StatusOK {
		t.Errorf("GET /drive = %d, want the app", rec.Code)
	}
}

func TestTheConfiguredDefaultQuotaIsEnforced(t *testing.T) {
	s := newTestServer(t, config.Config{DefaultQuotaBytes: 100})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	ws := testutil.CreateWorkspace(t, s.App, user, "Team")
	token := testutil.Token(t, user)

	body := "--b\r\nContent-Disposition: form-data; name=\"workspace\"\r\n\r\n" + ws.Id +
		"\r\n--b\r\nContent-Disposition: form-data; name=\"files\"; filename=\"big.txt\"\r\nContent-Type: text/plain\r\n\r\n" +
		string(make([]byte, 101)) + "\r\n--b--\r\n"
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: token, Body: body, ContentType: "multipart/form-data; boundary=b"})
	if rec.Code != http.StatusOK {
		t.Fatalf("batch = %d %s", rec.Code, rec.Body.String())
	}
	if got := decode(t, rec)["results"].([]any)[0].(map[string]any); got["status"] != "error" || got["code"] != float64(413) {
		t.Errorf("result = %v, want a 413 failure", got)
	}
}
