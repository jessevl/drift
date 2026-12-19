// @file helpers_test.go
// @description Test fixtures for the WebDAV endpoint: a full server (server.Setup) on a real listener, a user with an app password, and small request and multistatus helpers.
package webdav_test

import (
	"encoding/xml"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/config"
	"drift/internal/server"
	"drift/internal/testutil"
	"drift/internal/webdav"
)

type env struct {
	t     *testing.T
	s     *testutil.Server
	ts    *httptest.Server
	user  *core.Record
	ws    *core.Record
	email string
	pass  string
	base  string // "/dav/<workspace>"
}

func newEnv(t *testing.T, cfg config.Config) *env {
	t.Helper()
	s := testutil.NewServer(t, func(app *tests.TestApp) { server.Setup(app, cfg, "test") })
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)

	user := testutil.CreateUser(t, s.App, "dav@example.com")
	ws := testutil.CreateWorkspace(t, s.App, user, "Team")
	e := &env{t: t, s: s, ts: ts, user: user, ws: ws, email: user.Email(), base: "/dav/" + ws.Id}
	_, e.pass = e.newPassword(user, "test")
	return e
}

func (e *env) newPassword(user *core.Record, name string) (id, password string) {
	e.t.Helper()
	id, password, err := webdav.NewPasswords(e.s.App).Create(user.Id, name)
	if err != nil {
		e.t.Fatal(err)
	}
	return id, password
}

type reply struct {
	Status int
	Header http.Header
	Body   string
}

// do sends a request as the test user.
func (e *env) do(method, p string, body string, headers ...string) reply {
	e.t.Helper()
	return e.doAs(e.email, e.pass, method, p, body, headers...)
}

func (e *env) doAs(user, pass, method, p, body string, headers ...string) reply {
	e.t.Helper()
	req, err := http.NewRequest(method, e.ts.URL+p, strings.NewReader(body))
	if err != nil {
		e.t.Fatal(err)
	}
	if user != "" {
		req.SetBasicAuth(user, pass)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatalf("%s %s: %v", method, p, err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return reply{Status: res.StatusCode, Header: res.Header, Body: string(b)}
}

// at is a path in the test workspace.
func (e *env) at(p string) string { return e.base + p }

// propfind lists the hrefs of a collection (depth 1) relative to the workspace.
func (e *env) list(p string) []string {
	e.t.Helper()
	r := e.do("PROPFIND", e.at(p), "", "Depth", "1")
	if r.Status != http.StatusMultiStatus {
		e.t.Fatalf("PROPFIND %s = %d %s", p, r.Status, r.Body)
	}
	return hrefs(e.t, r.Body, e.base)
}

type multistatus struct {
	Responses []struct {
		Href string `xml:"href"`
	} `xml:"response"`
}

func hrefs(t *testing.T, body, base string) []string {
	t.Helper()
	var ms multistatus
	if err := xml.Unmarshal([]byte(body), &ms); err != nil {
		t.Fatalf("multistatus: %v\n%s", err, body)
	}
	var out []string
	for _, r := range ms.Responses {
		out = append(out, strings.TrimPrefix(r.Href, base))
	}
	return out
}

func contains(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

// itemID returns the id of the live item with the name in the folder.
func (e *env) itemID(parent, name string) string {
	e.t.Helper()
	var id string
	err := e.s.App.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND parent = {:p} AND name = {:n} AND deleted = ''").
		Bind(dbx.Params{"ws": e.ws.Id, "p": parent, "n": name}).Row(&id)
	if err != nil {
		e.t.Fatalf("item %q in %q: %v", name, parent, err)
	}
	return id
}

func (e *env) count(where string, params dbx.Params) int {
	e.t.Helper()
	var n int
	params["ws"] = e.ws.Id
	if err := e.s.App.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND " + where).Bind(params).Row(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}
