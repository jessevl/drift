// @file routes_test.go
// @description GET /api/places/search: needs a signed-in user, finds cities by prefix and rejects nothing silently.
package places_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/places"
	"drift/internal/testutil"
)

func TestSearchEndpoint(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			places.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	token := testutil.Token(t, testutil.CreateUser(t, s.App, "a@example.com"))

	if rec := s.Do(testutil.Request{Method: "GET", URL: "/api/places/search?q=lisb"}); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", rec.Code)
	}
	rec := s.Do(testutil.Request{Method: "GET", URL: "/api/places/search?q=lisb&limit=3", Token: token})
	var body struct {
		Places []places.Place `json:"places"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &body) != nil || len(body.Places) == 0 || body.Places[0].City != "Lisbon" || body.Places[0].Country != "Portugal" {
		t.Errorf("lisb: %d %s", rec.Code, rec.Body.String())
	}
	rec = s.Do(testutil.Request{Method: "GET", URL: "/api/places/search?q=", Token: token})
	if rec.Code != http.StatusOK || rec.Body.String() != `{"places":[]}` {
		t.Errorf("empty query: %d %s", rec.Code, rec.Body.String())
	}
}
