// @file suite_accounts_test.go
// @description Suite accounts under Yard through the wired server: the push routes and their keys, standalone 404s, upsert, role-following household membership, disabling, removal, every negative id-token case (the check is the kit's suitetoken), password sign-in for the owner only, and the closed doors of a managed server.
// Used by: make check (go test ./internal/server).
package server

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/jessevl/frameer/go/suitetoken"
	"github.com/jessevl/frameer/go/suitetoken/suitetokentest"

	"drift/internal/config"
	"drift/internal/testutil"
)

const (
	suiteSecret = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
	suiteYard   = "https://box.local"
)

// suiteKeys are the push and sign-in keys of suiteSecret, as Yard derives them.
func suiteKeys() suitetoken.Keys {
	k, err := suitetoken.Derive(suiteSecret)
	if err != nil {
		panic(err)
	}
	return k
}

func pushHeader() map[string]string {
	return map[string]string{"Authorization": "Suite " + suiteKeys().Push}
}

// managedServer is a managed Drift whose claim is spent: the owner Jelle, "Personal" and the household "Verbeek".
func managedServer(t *testing.T) *testutil.Server {
	t.Helper()
	s := newTestServer(t, config.Config{SetupToken: claimToken, YardURL: suiteYard, SuiteSecret: suiteSecret})
	acceptLink(t, s, claimToken, claimBody)
	return s
}

func put(t *testing.T, s *testutil.Server, sub, body string) *suiteRec {
	t.Helper()
	return &suiteRec{s.Do(testutil.Request{Method: http.MethodPut, URL: "/api/suite/people/" + sub, Body: body, Headers: pushHeader()})}
}

type suiteRec struct{ *httptest.ResponseRecorder }

func memberRole(t *testing.T, s *testutil.Server, email, workspaceName string) string {
	t.Helper()
	var role string
	err := s.App.DB().NewQuery(`SELECT m.role FROM workspace_members m JOIN users u ON u.id = m.user JOIN workspaces w ON w.id = m.workspace
		WHERE u.email = {:e} AND w.name = {:n}`).Bind(map[string]any{"e": email, "n": workspaceName}).Row(&role)
	if err != nil {
		return ""
	}
	return role
}

type idClaims = suitetoken.Claims

var jtiCounter int

func goodClaims() idClaims {
	jtiCounter++
	now := time.Now().Unix()
	return idClaims{Iss: suiteYard, Aud: "drift", Sub: "sanne1", Iat: now, Exp: now + 120, Nonce: "n-1", Jti: fmt.Sprintf("jti-%d", jtiCounter), Name: "Sanne", Email: "sanne@example.com", Role: "member"}
}

// mint signs anything under any alg header, so the cases Yard never sends can be made.
func mint(c idClaims, alg string, key []byte) string {
	tok, err := suitetokentest.SignWithHeader(map[string]string{"alg": alg, "typ": "JWT"}, c, key)
	if err != nil {
		panic(err)
	}
	return tok
}

var signinCalls int

func signin(s *testutil.Server, token, nonce string) int {
	signinCalls++
	body, _ := json.Marshal(map[string]string{"idToken": token, "nonce": nonce})
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/suite/signin", Body: string(body), RemoteAddr: fmt.Sprintf("198.51.100.%d:1", signinCalls%250+1)})
	return rec.Code
}

func TestSuiteInfoAndStandaloneRoutes(t *testing.T) {
	s := newTestServer(t, config.Config{})
	if out := decode(t, s.Get("/api/suite/info", "")); out["managed"] != false || len(out) != 1 {
		t.Fatalf("standalone info = %v", out)
	}
	for _, c := range []struct{ method, url string }{
		{"GET", "/api/suite/roles"}, {"GET", "/api/suite/people"}, {"GET", "/api/suite/dbadmin"}, {"PUT", "/api/suite/dbadmin"}, {"DELETE", "/api/suite/dbadmin"}, {"PUT", "/api/suite/people/x"}, {"DELETE", "/api/suite/people/x"}, {"POST", "/api/suite/signin"},
	} {
		rec := s.Do(testutil.Request{Method: c.method, URL: c.url, Body: `{}`, Headers: pushHeader()})
		if rec.Code != http.StatusNotFound {
			t.Errorf("standalone %s %s = %d, want 404", c.method, c.url, rec.Code)
		}
	}
	m := managedServer(t)
	out := decode(t, m.Get("/api/suite/info", ""))
	if out["managed"] != true || out["yardUrl"] != suiteYard || out["clientId"] != "drift" {
		t.Fatalf("managed info = %v", out)
	}
}

func TestSuitePushRoutesNeedTheKey(t *testing.T) {
	s := managedServer(t)
	good := suiteKeys().Push
	wrong := strings.Repeat("a", 64)
	signinKeyAsPush := hex.EncodeToString(suiteKeys().Signin)
	for _, h := range []string{"", "Suite " + wrong, "Suite " + signinKeyAsPush, "Bearer " + good, good, "Suite", "Suite  " + good} {
		for _, c := range []struct{ method, url string }{{"GET", "/api/suite/roles"}, {"GET", "/api/suite/people"}, {"GET", "/api/suite/dbadmin"}, {"PUT", "/api/suite/dbadmin"}, {"DELETE", "/api/suite/dbadmin"}, {"PUT", "/api/suite/people/x"}, {"DELETE", "/api/suite/people/x"}} {
			rec := s.Do(testutil.Request{Method: c.method, URL: c.url, Body: `{}`, Headers: map[string]string{"Authorization": h}})
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("%s %s with %q = %d, want 401", c.method, c.url, h, rec.Code)
			}
		}
	}
	rec := s.Do(testutil.Request{Method: "GET", URL: "/api/suite/roles", Headers: pushHeader()})
	if rec.Code != 200 {
		t.Fatalf("roles with the key: %d %s", rec.Code, rec.Body)
	}
	roles := decode(t, rec)["roles"].(map[string]any)
	for _, k := range []string{"admin", "member"} {
		d, _ := roles[k].(string)
		if d == "" || len([]rune(d)) > 80 {
			t.Errorf("role %s description %q must be 1 to 80 characters", k, d)
		}
	}
}

func TestSuitePutCreatesUpdatesAndFollowsTheRoleInTheHousehold(t *testing.T) {
	s := managedServer(t)
	rec := put(t, s, "sanne1", `{"name":"Sanne","email":"sanne@example.com","role":"member","enabled":true}`)
	if rec.Code != 200 {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	if got := decode(t, rec.ResponseRecorder); got["sub"] != "sanne1" || got["role"] != "member" || got["enabled"] != true {
		t.Fatalf("answer = %v", got)
	}
	if memberRole(t, s, "sanne@example.com", "Personal") != "owner" {
		t.Error("the new person has no Personal workspace of their own")
	}
	if got := memberRole(t, s, "sanne@example.com", "Verbeek"); got != "member" {
		t.Errorf("household role = %q, want member", got)
	}
	// The role changes: the membership follows.
	put(t, s, "sanne1", `{"name":"Sanne V","email":"sanne@example.com","role":"admin","enabled":true}`)
	if got := memberRole(t, s, "sanne@example.com", "Verbeek"); got != "admin" {
		t.Errorf("after admin: %q", got)
	}
	put(t, s, "sanne1", `{"name":"Sanne V","email":"sanne@example.com","role":"member","enabled":true}`)
	if got := memberRole(t, s, "sanne@example.com", "Verbeek"); got != "member" {
		t.Errorf("after member again: %q", got)
	}
	// Disabled: sessions end (the token key changes), memberships stay.
	u, _ := s.App.FindAuthRecordByEmail("users", "sanne@example.com")
	before := u.TokenKey()
	if rec := put(t, s, "sanne1", `{"name":"Sanne V","email":"sanne@example.com","role":"member","enabled":false}`); rec.Code != 200 || decode(t, rec.ResponseRecorder)["enabled"] != false {
		t.Fatalf("disable: %d %s", rec.Code, rec.Body)
	}
	u, _ = s.App.FindAuthRecordByEmail("users", "sanne@example.com")
	if u.TokenKey() == before {
		t.Error("disabling did not end the person's sessions")
	}
	if memberRole(t, s, "sanne@example.com", "Verbeek") != "member" {
		t.Error("disabling removed the membership")
	}
	list := s.Do(testutil.Request{Method: "GET", URL: "/api/suite/people", Headers: pushHeader()}).Body.String()
	if !strings.Contains(list, `"sub":"sanne1"`) || !strings.Contains(list, `"sub":null`) || !strings.Contains(list, `"enabled":false`) {
		t.Errorf("people must list the linked person and the unlinked owner: %s", list)
	}
}

func TestSuitePutRejectsBadInput(t *testing.T) {
	s := managedServer(t)
	for name, c := range map[string]struct{ sub, body string }{
		"unknown role": {"a1", `{"name":"A","email":"a@example.com","role":"boss"}`},
		"bad e-mail":   {"a1", `{"name":"A","email":"not-an-email","role":"member"}`},
		"no name":      {"a1", `{"name":"","email":"a@example.com","role":"member"}`},
		"long name":    {"a1", `{"name":"` + strings.Repeat("x", 81) + `","email":"a@example.com","role":"member"}`},
		"bad sub":      {"a%20b", `{"name":"A","email":"a@example.com","role":"member"}`},
		"not json":     {"a1", `nope`},
	} {
		if rec := put(t, s, c.sub, c.body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d %s, want 400", name, rec.Code, rec.Body)
		}
	}
	put(t, s, "a1", `{"name":"A","email":"a@example.com","role":"member"}`)
	rec := put(t, s, "b2", `{"name":"B","email":"A@example.com","role":"member"}`)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"email"`) {
		t.Errorf("e-mail in use: %d %s, want 409 with data.email", rec.Code, rec.Body)
	}
}

func TestSuiteOwnerLinkingAndASecondOwner(t *testing.T) {
	s := managedServer(t)
	rec := put(t, s, "jelle1", `{"name":"Jelle","email":"jelle@example.com","role":"owner","enabled":false}`)
	if rec.Code != 200 || decode(t, rec.ResponseRecorder)["role"] != "owner" || decode(t, rec.ResponseRecorder)["enabled"] != true {
		t.Fatalf("link owner: %d %s", rec.Code, rec.Body)
	}
	if n := userCount(t, s); n != 1 {
		t.Fatalf("%d users: the owner must be linked, not copied", n)
	}
	if rec := put(t, s, "other", `{"name":"Other","email":"other@example.com","role":"owner"}`); rec.Code != http.StatusConflict {
		t.Errorf("second owner: %d, want 409", rec.Code)
	}
	del := s.Do(testutil.Request{Method: "DELETE", URL: "/api/suite/people/jelle1", Headers: pushHeader()})
	if del.Code != http.StatusConflict {
		t.Errorf("delete owner: %d, want 409", del.Code)
	}
}

func TestSuiteDeleteKeepsOrDeletes(t *testing.T) {
	s := managedServer(t)
	for _, sub := range []string{"p1", "p2"} {
		put(t, s, sub, fmt.Sprintf(`{"name":"%s","email":"%s@example.com","role":"member"}`, sub, sub))
	}
	del := func(sub, q string) int {
		return s.Do(testutil.Request{Method: "DELETE", URL: "/api/suite/people/" + sub + q, Headers: pushHeader()}).Code
	}
	if c := del("nobody", ""); c != 204 {
		t.Errorf("unknown sub: %d, want 204", c)
	}
	if c := del("p1", "?data=bogus"); c != 400 {
		t.Errorf("bad data: %d, want 400", c)
	}
	if c := del("p1", "?data=delete"); c != 204 {
		t.Fatalf("delete: %d", c)
	}
	if _, err := s.App.FindAuthRecordByEmail("users", "p1@example.com"); err == nil {
		t.Error("data=delete left the account")
	}
	var n int
	_ = s.App.DB().NewQuery(`SELECT COUNT(*) FROM workspaces WHERE name = 'Personal'`).Row(&n)
	if n != 2 { // Jelle's and p2's
		t.Errorf("%d Personal workspaces after delete, want 2", n)
	}
	if c := del("p2", ""); c != 204 {
		t.Fatalf("keep: %d", c)
	}
	if _, err := s.App.FindAuthRecordByEmail("users", "p2@example.com"); err == nil {
		t.Error("data=keep left the account")
	}
	owner, _ := s.App.FindAuthRecordByEmail("users", "jelle@example.com")
	var kept int
	_ = s.App.DB().NewQuery(`SELECT COUNT(*) FROM workspaces WHERE owner = {:o} AND name = 'p2 (kept)'`).Bind(map[string]any{"o": owner.Id}).Row(&kept)
	if kept != 1 {
		t.Errorf("data=keep: %d kept workspaces owned by the owner, want 1", kept)
	}
}

func TestSuiteSignInAcceptsAGoodTokenAndRefusesEveryBadOne(t *testing.T) {
	s := managedServer(t)
	signKey := suiteKeys().Signin
	pushKey, _ := hex.DecodeString(suiteKeys().Push)
	good := goodClaims()
	body, _ := json.Marshal(map[string]string{"idToken": mint(good, "HS256", signKey), "nonce": good.Nonce})
	rec := s.Do(testutil.Request{Method: "POST", URL: "/api/suite/signin", Body: string(body)})
	if rec.Code != 200 {
		t.Fatalf("good token: %d %s", rec.Code, rec.Body)
	}
	out := decode(t, rec)
	if out["token"] == "" || out["token"] == nil || out["record"].(map[string]any)["email"] != "sanne@example.com" {
		t.Fatalf("not the normal session response: %v", out)
	}
	if memberRole(t, s, "sanne@example.com", "Verbeek") != "member" {
		t.Error("signing in did not join the household")
	}
	if c := signin(s, mint(good, "HS256", signKey), good.Nonce); c != 401 {
		t.Errorf("replayed jti: %d, want 401", c)
	}
	with := func(edit func(*idClaims)) string { c := goodClaims(); edit(&c); return mint(c, "HS256", signKey) }
	now := time.Now().Unix()
	cases := map[string]string{
		"alg none":     mint(goodClaims(), "none", nil),
		"alg HS384":    mint(goodClaims(), "HS384", signKey),
		"alg RS256":    mint(goodClaims(), "RS256", signKey),
		"wrong aud":    with(func(c *idClaims) { c.Aud = "harbour" }),
		"wrong iss":    with(func(c *idClaims) { c.Iss = "https://evil.example" }),
		"expired":      with(func(c *idClaims) { c.Exp = now - 5 }),
		"iat ahead":    with(func(c *idClaims) { c.Iat = now + 15*60; c.Exp = now + 20*60 }),
		"wrong nonce":  with(func(c *idClaims) { c.Nonce = "other" }),
		"wrong key":    mint(goodClaims(), "HS256", []byte("0123456789abcdef0123456789abcdef")),
		"the push key": mint(goodClaims(), "HS256", pushKey),
		"no jti":       with(func(c *idClaims) { c.Jti = "" }),
		"no iat":       with(func(c *idClaims) { c.Iat = 0 }),
		"exp 30m":      with(func(c *idClaims) { c.Exp = now + 30*60 }),
		"bad sub":      with(func(c *idClaims) { c.Sub = "sanne/1" }),
	}
	for name, tok := range cases {
		if c := signin(s, tok, "n-1"); c != 401 {
			t.Errorf("%s: %d, want 401", name, c)
		}
	}
	for name, tok := range map[string]string{"garbage": "not.a.jwt!", "one part": "abc", "empty": ""} {
		if c := signin(s, tok, "n-1"); c != 400 {
			t.Errorf("%s: %d, want 400", name, c)
		}
	}
	// An iat a minute ahead is inside the 5 minute skew.
	if c := signin(s, with(func(c *idClaims) { c.Iat = now + 60 }), "n-1"); c != 200 {
		t.Errorf("iat 1 minute ahead: %d, want 200", c)
	}
	// A disabled person is refused with 403, and the token cannot re-enable them.
	put(t, s, "sanne1", `{"name":"Sanne","email":"sanne@example.com","role":"member","enabled":false}`)
	if c := signin(s, with(func(c *idClaims) {}), "n-1"); c != 403 {
		t.Errorf("disabled: %d, want 403", c)
	}
	if u, _ := s.App.FindAuthRecordByEmail("users", "sanne@example.com"); !u.GetBool("disabled") {
		t.Error("a sign-in attempt re-enabled a disabled person")
	}
}

func TestSuiteSignInHealsAMissedPushAndIsRateLimited(t *testing.T) {
	s := managedServer(t)
	c := goodClaims()
	c.Role = "admin"
	c.Name = "Sanne Admin"
	if code := signin(s, mint(c, "HS256", suiteKeys().Signin), c.Nonce); code != 200 {
		t.Fatalf("sign-in: %d", code)
	}
	if memberRole(t, s, "sanne@example.com", "Verbeek") != "admin" {
		t.Error("the token's role did not reach the household")
	}
	limited := false
	for i := 0; i < 12 && !limited; i++ {
		body, _ := json.Marshal(map[string]string{"idToken": "x.y.z", "nonce": "n"})
		limited = s.Do(testutil.Request{Method: "POST", URL: "/api/suite/signin", Body: string(body), RemoteAddr: "203.0.113.9:1"}).Code == 429
	}
	if !limited {
		t.Error("/api/suite/signin is not rate limited")
	}
}

func TestManagedHasNoPasswordSignInForAnyone(t *testing.T) {
	s := managedServer(t)
	put(t, s, "sanne1", `{"name":"Sanne","email":"sanne@example.com","role":"member"}`)
	u, _ := s.App.FindAuthRecordByEmail("users", "sanne@example.com")
	u.SetPassword("a long enough password")
	if err := s.App.Save(u); err != nil {
		t.Fatal(err)
	}
	for _, email := range []string{"sanne@example.com", "jelle@example.com"} {
		for _, ip := range []string{"192.168.1.20:1", "100.64.1.2:1", "198.51.100.2:1"} {
			rec := s.Do(testutil.Request{Method: "POST", URL: "/api/collections/users/auth-with-password", Body: fmt.Sprintf(`{"identity":%q,"password":"a long enough password"}`, email), RemoteAddr: ip})
			if rec.Code != 403 || !strings.Contains(rec.Body.String(), "Sign in with Yard.") {
				t.Errorf("%s password sign-in from %s: %d %s, want 403 Sign in with Yard.", email, ip, rec.Code, rec.Body.String())
			}
		}
	}
}

func dbadmin(s *testutil.Server, method, body string, h map[string]string, ip string) *httptest.ResponseRecorder {
	return s.Do(testutil.Request{Method: method, URL: "/api/suite/dbadmin", Body: body, Headers: h, RemoteAddr: ip})
}

func TestManagedClaimMakesNoSuperuser(t *testing.T) {
	s := managedServer(t)
	if n, _ := s.App.CountRecords(core.CollectionNameSuperusers); n != 0 {
		t.Fatalf("%d superusers after the managed claim, want none", n)
	}
	if code := superuserLogin(s, "jelle@example.com", "a long enough password"); code == http.StatusOK {
		t.Error("the owner's password opens the database admin under Yard")
	}
}

func TestSuiteDBAdminRoutes(t *testing.T) {
	s := managedServer(t)
	for _, h := range []map[string]string{nil, {"Authorization": "Suite " + strings.Repeat("a", 64)}} {
		for _, m := range []string{"GET", "PUT", "DELETE"} {
			if rec := dbadmin(s, m, `{"password":"a long enough password"}`, h, ""); rec.Code != http.StatusUnauthorized {
				t.Errorf("%s dbadmin with a wrong key: %d, want 401", m, rec.Code)
			}
		}
	}
	if n, _ := s.App.CountRecords(core.CollectionNameSuperusers); n != 0 {
		t.Fatal("a refused call made a superuser")
	}
	want := "dbadmin@drift.yard.local"
	if body := decode(t, dbadmin(s, "GET", "", pushHeader(), "")); body["enabled"] != false || body["email"] != want {
		t.Errorf("GET before: %v", body)
	}
	if rec := dbadmin(s, "PUT", `{"password":"short"}`, pushHeader(), ""); rec.Code != 400 {
		t.Errorf("short password: %d, want 400", rec.Code)
	}
	rec := dbadmin(s, "PUT", `{"password":"a long enough password"}`, pushHeader(), "")
	if rec.Code != 200 || decode(t, rec)["email"] != want {
		t.Fatalf("PUT: %d %s", rec.Code, rec.Body)
	}
	if body := decode(t, dbadmin(s, "GET", "", pushHeader(), "")); body["enabled"] != true {
		t.Errorf("GET after: %v", body)
	}
	if code := superuserLogin(s, want, "a long enough password"); code != http.StatusOK {
		t.Errorf("database admin sign-in at home: %d", code)
	}
	// From a public address the superuser is refused, whatever the password.
	pub := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/_superusers/auth-with-password", Body: fmt.Sprintf(`{"identity":%q,"password":"a long enough password"}`, want), RemoteAddr: "198.51.100.2:1"})
	if pub.Code != http.StatusForbidden {
		t.Errorf("database admin sign-in from a public address: %d, want 403", pub.Code)
	}
	// A new password replaces the old one.
	if rec := dbadmin(s, "PUT", `{"password":"another long password"}`, pushHeader(), ""); rec.Code != 200 {
		t.Fatalf("PUT again: %d", rec.Code)
	}
	if superuserLogin(s, want, "a long enough password") == http.StatusOK || superuserLogin(s, want, "another long password") != http.StatusOK {
		t.Error("the second PUT did not replace the password")
	}
	if rec := dbadmin(s, "DELETE", "", pushHeader(), ""); rec.Code != 204 {
		t.Errorf("DELETE: %d, want 204", rec.Code)
	}
	if n, _ := s.App.CountRecords(core.CollectionNameSuperusers); n != 0 {
		t.Error("DELETE left the superuser")
	}
	if rec := dbadmin(s, "DELETE", "", pushHeader(), ""); rec.Code != 204 {
		t.Errorf("DELETE twice: %d, want 204", rec.Code)
	}
}

func TestStandaloneDBAdminRoutesAreAbsent(t *testing.T) {
	s := newTestServer(t, config.Config{})
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		if rec := dbadmin(s, m, `{"password":"a long enough password"}`, pushHeader(), ""); rec.Code != http.StatusNotFound {
			t.Errorf("standalone %s dbadmin: %d, want 404", m, rec.Code)
		}
	}
}

func TestStandaloneOwnerPasswordSignInFromPublicIsUnchanged(t *testing.T) {
	s := newTestServer(t, config.Config{})
	u := testutil.CreateUser(t, s.App, "owner@example.com")
	u.SetPassword("a long enough password")
	if err := s.App.Save(u); err != nil {
		t.Fatal(err)
	}
	rec := s.Do(testutil.Request{Method: "POST", URL: "/api/collections/users/auth-with-password", Body: `{"identity":"owner@example.com","password":"a long enough password"}`, RemoteAddr: "198.51.100.3:1"})
	if rec.Code != 200 {
		t.Errorf("standalone password sign-in from public: %d %s, want 200", rec.Code, rec.Body.String())
	}
}

func TestManagedServerClosesRegistration(t *testing.T) {
	s := managedServer(t)
	rec := s.Do(testutil.Request{Method: "POST", URL: "/api/collections/users/records", Body: `{"email":"new@example.com","password":"a long enough password","passwordConfirm":"a long enough password","name":"N"}`})
	if rec.Code != http.StatusForbidden {
		t.Errorf("registration on a managed server: %d, want 403", rec.Code)
	}
	if decode(t, s.Get("/api/config", ""))["registrationOpen"] != false {
		t.Error("config says registration is open")
	}
}

func TestOnlyOneSuiteVariableStaysStandalone(t *testing.T) {
	s := newTestServer(t, config.Config{YardURL: suiteYard})
	if decode(t, s.Get("/api/suite/info", ""))["managed"] != false {
		t.Error("one variable made Drift managed")
	}
}

func TestAnAdminFromYardChangesServerSettingsAMemberDoesNot(t *testing.T) {
	s := managedServer(t)
	put(t, s, "ad", `{"name":"Ad","email":"ad@example.com","role":"admin"}`)
	put(t, s, "me", `{"name":"Me","email":"me@example.com","role":"member"}`)
	token := func(email string) string {
		u, _ := s.App.FindAuthRecordByEmail("users", email)
		return testutil.Token(t, u)
	}
	for email, want := range map[string]int{"ad@example.com": http.StatusOK, "me@example.com": http.StatusForbidden} {
		if got := s.Get("/api/packs", token(email)).Code; got != want {
			t.Errorf("GET /api/packs as %s = %d, want %d", email, got, want)
		}
	}
}

func TestSuiteMeTellsTheRoleAndTheHousehold(t *testing.T) {
	s := managedServer(t)
	put(t, s, "ad", `{"name":"Ad","email":"ad@example.com","role":"admin"}`)
	if c := s.Get("/api/suite/me", "").Code; c != http.StatusUnauthorized {
		t.Fatalf("anonymous: %d, want 401", c)
	}
	u, _ := s.App.FindAuthRecordByEmail("users", "ad@example.com")
	out := decode(t, s.Get("/api/suite/me", testutil.Token(t, u)))
	house, _ := s.App.FindFirstRecordByData("workspaces", "isHousehold", true)
	if out["admin"] != true || out["owner"] != false || out["managed"] != true || out["household"] != house.Id {
		t.Fatalf("me = %v", out)
	}
}

// A person Yard pushes before any owner exists (no claim yet) must not become the owner: under Yard only the owner
// role makes one. Found by Yard's suite-check against a fresh Drift.
func TestSuitePushedMemberNeverBecomesOwner(t *testing.T) {
	s := newTestServer(t, config.Config{YardURL: suiteYard, SuiteSecret: suiteSecret})
	if rec := put(t, s, "m1", `{"name":"Mia","email":"mia@example.com","role":"member"}`); rec.Code != 200 || decode(t, rec.ResponseRecorder)["role"] != "member" {
		t.Fatalf("push member: %d %s", rec.Code, rec.Body)
	}
	if rec := put(t, s, "m1", `{"name":"Mia","email":"mia@example.com","role":"member","enabled":false}`); rec.Code != 200 {
		t.Fatalf("update member: %d %s", rec.Code, rec.Body)
	}
	if rec := put(t, s, "o1", `{"name":"Jelle","email":"jelle@example.com","role":"owner"}`); rec.Code != 200 || decode(t, rec.ResponseRecorder)["role"] != "owner" {
		t.Fatalf("push owner: %d %s", rec.Code, rec.Body)
	}
}

// Removing someone before Drift has an owner (no claim yet) answers 409, not 500: kept things go to the owner.
func TestSuiteRemoveWithoutAnOwnerIs409(t *testing.T) {
	s := newTestServer(t, config.Config{YardURL: suiteYard, SuiteSecret: suiteSecret})
	put(t, s, "m1", `{"name":"Mia","email":"mia@example.com","role":"member"}`)
	if c := s.Do(testutil.Request{Method: "DELETE", URL: "/api/suite/people/m1?data=keep", Headers: pushHeader()}).Code; c != http.StatusConflict {
		t.Errorf("remove without owner: %d, want 409", c)
	}
}
