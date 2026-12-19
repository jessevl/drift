// @file suite_test.go
// @description Tests the suite apps list: parsing of DRIFT_SUITE_APPS and that only signed-in people can read it.
package suite_test

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/suite"
	"drift/internal/testutil"
)

func TestParse(t *testing.T) {
	got := suite.Parse(" Drift=https://drift.home , Harbour=http://192.168.1.5:8080/mail,Bad,=https://x.y,Ftp=ftp://x.y,Js=javascript:alert(1),Host=https://,NoUrl= ,Lighthouse=https://lh.home")
	want := []suite.App{
		{ID: "drift", Name: "Drift", URL: "https://drift.home"},
		{ID: "harbour", Name: "Harbour", URL: "http://192.168.1.5:8080/mail"},
		{ID: "lighthouse", Name: "Lighthouse", URL: "https://lh.home"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
	if got := suite.Parse(""); got == nil || len(got) != 0 {
		t.Errorf("empty = %#v", got)
	}
}

func serve(t *testing.T, raw string) (*testutil.Server, string) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			suite.RegisterRoutes(se.Router, raw, nil)
			return se.Next()
		})
	})
	return s, testutil.Token(t, testutil.CreateUser(t, s.App, "u@example.com"))
}

func TestListNeedsSignIn(t *testing.T) {
	s, token := serve(t, "Yard=https://yard.home")
	if rec := s.Get("/api/suite/apps", ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("signed out = %d", rec.Code)
	}
	rec := s.Get("/api/suite/apps", token)
	if rec.Code != http.StatusOK {
		t.Fatalf("signed in = %d", rec.Code)
	}
	var body struct {
		Apps []suite.App `json:"apps"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || len(body.Apps) != 1 || body.Apps[0].ID != "yard" {
		t.Errorf("body = %s", rec.Body)
	}
}

func TestListIsEmptyWhenUnset(t *testing.T) {
	s, token := serve(t, "")
	if body := s.Get("/api/suite/apps", token).Body.String(); body != `{"apps":[]}` {
		t.Errorf("body = %s", body)
	}
}
