// @file session_test.go
// @description POST /api/devices/session and the app-password list, rename and revoke for devices: the answer equals password sign-in's, lastUsed moves, one 401 for every refusal, a dav password is refused, revoking stops the session, rate limits; the token is short and not renewable, and a device session cannot make, rename or remove credentials.
package devices_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"

	"drift/internal/devices"
	"drift/internal/testutil"
)

func keys(m map[string]any) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func TestSessionAnswersLikePasswordSignIn(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	got := w.session(device)
	if got.Code != http.StatusOK {
		t.Fatalf("session = %d %s", got.Code, got.Body.String())
	}
	want := w.post("/api/collections/users/auth-with-password", "", `{"identity":"alice@example.com","password":"password1234"}`)
	if want.Code != http.StatusOK {
		t.Fatalf("password sign-in = %d %s", want.Code, want.Body.String())
	}
	g, p := w.obj(got), w.obj(want)
	if fmt.Sprint(keys(g)) != fmt.Sprint(keys(p)) {
		t.Errorf("session keys %v differ from sign-in's %v", keys(g), keys(p))
	}
	gr, pr := g["record"].(map[string]any), p["record"].(map[string]any)
	if fmt.Sprint(keys(gr)) != fmt.Sprint(keys(pr)) {
		t.Errorf("record keys %v differ from sign-in's %v", keys(gr), keys(pr))
	}
	for _, k := range []string{"id", "email", "collectionName", "name"} {
		if gr[k] != pr[k] {
			t.Errorf("record.%s = %v, sign-in gave %v", k, gr[k], pr[k])
		}
	}
	token, _ := g["token"].(string)
	if rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/app-passwords", Token: token}); rec.Code != http.StatusOK {
		t.Errorf("the session token does not work: %d %s", rec.Code, rec.Body.String())
	}
}

// tokenClaims reads the payload of a token.
func tokenClaims(t *testing.T, token string) map[string]any {
	t.Helper()
	claims, err := security.ParseUnverifiedJWT(token)
	if err != nil {
		t.Fatalf("not a token: %v", err)
	}
	return claims
}

// A removed phone must lose access: its token is short and auth-refresh cannot make it a longer one.
func TestDeviceTokensAreShortAndCannotBeRenewed(t *testing.T) {
	w := newWorld(t)
	claimed := w.obj(w.claim(w.grant(w.aliceTok, "{}"), "", "Pixel"))
	device := claimed["device"].(string)
	fromSession := w.obj(w.session(device))["token"].(string)
	for name, token := range map[string]string{"claim": claimed["token"].(string), "session": fromSession} {
		claims := tokenClaims(t, token)
		if renewable, _ := claims["refreshable"].(bool); renewable {
			t.Errorf("%s: the token can be renewed", name)
		}
		exp, _ := claims["exp"].(float64)
		if left := time.Until(time.Unix(int64(exp), 0)); left <= 0 || left > devices.SessionTTL+time.Minute {
			t.Errorf("%s: the token lasts %v, want at most %v", name, left, devices.SessionTTL)
		}
		rec := w.post("/api/collections/users/auth-refresh", token, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: auth-refresh = %d %s", name, rec.Code, rec.Body.String())
		}
		if got, _ := w.obj(rec)["token"].(string); got != token {
			t.Errorf("%s: auth-refresh handed out a different token", name)
		}
	}
	// The control: a person's own session is renewable, so the claim really tells the two apart.
	if renewable, _ := tokenClaims(t, w.aliceTok)["refreshable"].(bool); !renewable {
		t.Fatal("a person's own token is not renewable: the test's control is wrong")
	}
}

// A stolen or removed phone must not be able to make a credential that outlives it.
func TestADeviceSessionCannotManageCredentials(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	other := w.link(w.aliceTok, "Tablet")
	token := w.obj(w.session(device))["token"].(string)
	before := w.count("SELECT COUNT(*) FROM app_passwords") + w.count("SELECT COUNT(*) FROM device_grants")
	for _, req := range []testutil.Request{
		{Method: http.MethodPost, URL: "/api/devices/grants", Body: "{}"},
		{Method: http.MethodPost, URL: "/api/app-passwords", Body: `{"name":"x"}`},
		{Method: http.MethodPatch, URL: "/api/app-passwords/" + idOf(other), Body: `{"name":"x"}`},
		{Method: http.MethodDelete, URL: "/api/app-passwords/" + idOf(other)},
	} {
		req.Token = token
		rec := w.s.Do(req)
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "linked device") {
			t.Errorf("%s %s with a device session = %d %s, want 403", req.Method, req.URL, rec.Code, rec.Body.String())
		}
	}
	if after := w.count("SELECT COUNT(*) FROM app_passwords") + w.count("SELECT COUNT(*) FROM device_grants"); after != before {
		t.Errorf("a device session changed the credentials: %d rows, was %d", after, before)
	}
	if rec := w.session(other); rec.Code != http.StatusOK {
		t.Errorf("the other device stopped working: %d", rec.Code)
	}
	// The person's own session still may.
	if rec := w.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + idOf(other), Token: w.aliceTok}); rec.Code != http.StatusNoContent {
		t.Errorf("the owner cannot remove a device: %d %s", rec.Code, rec.Body.String())
	}
}

func TestSessionUpdatesLastUsed(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	var before string
	if err := w.s.App.DB().NewQuery("SELECT COALESCE(lastUsed, '') FROM app_passwords WHERE id = {:id}").Bind(map[string]any{"id": idOf(device)}).Row(&before); err != nil || before != "" {
		t.Fatalf("lastUsed before = %q (%v), want empty", before, err)
	}
	if rec := w.session(device); rec.Code != http.StatusOK {
		t.Fatal(rec.Body.String())
	}
	var after string
	_ = w.s.App.DB().NewQuery("SELECT COALESCE(lastUsed, '') FROM app_passwords WHERE id = {:id}").Bind(map[string]any{"id": idOf(device)}).Row(&after)
	if after == "" {
		t.Error("lastUsed not set by a session")
	}
}

func TestEverySessionRefusalIsTheSame401(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	revoked := w.link(w.aliceTok, "Lost phone")
	disabled := w.link(w.bobTok, "Bob's phone")
	removedUser := testutil.CreateUser(t, w.s.App, "carol@example.com")
	removed := w.link(testutil.Token(t, removedUser), "Carol's phone")
	_, dav, err := w.pw.Create(w.alice.Id, "Laptop")
	if err != nil {
		t.Fatal(err)
	}

	if rec := w.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + idOf(revoked), Token: w.aliceTok}); rec.Code != http.StatusNoContent {
		t.Fatalf("revoke = %d", rec.Code)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE users SET disabled = 1 WHERE id = {:u}").Bind(map[string]any{"u": w.bob.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := w.s.App.Delete(removedUser); err != nil {
		t.Fatal(err)
	}
	_, secret, _ := strings.Cut(device, ".")
	cases := map[string]string{
		"unknown id":   "nosuchdevice123." + secret,
		"wrong secret": idOf(device) + ".wrongsecretwrongsecretwrongsec",
		"no dot":       "justonepart",
		"empty secret": idOf(device) + ".",
		"revoked":      revoked,
		"dav password": dav,
		"disabled":     disabled,
		"removed user": removed,
		"too long":     idOf(device) + "." + fmt.Sprintf("%0300d", 1),
	}
	var first string
	for name, d := range cases {
		rec := w.session(d)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s = %d %s, want 401", name, rec.Code, rec.Body.String())
			continue
		}
		if got := rec.Header().Get(devices.RemovedHeader); got != devices.RemovedValue {
			t.Errorf("%s: %s = %q, want %q (a phone drops its link only on Drift's own 401)", name, devices.RemovedHeader, got, devices.RemovedValue)
		}
		if first == "" {
			first = rec.Body.String()
		} else if rec.Body.String() != first {
			t.Errorf("%s answered %q, others %q", name, rec.Body.String(), first)
		}
	}
	if rec := w.session(device); rec.Code != http.StatusOK {
		t.Errorf("the healthy device stopped working: %d", rec.Code)
	}
}

func TestSessionBodyMustBeJSONWithADevice(t *testing.T) {
	w := newWorld(t)
	for name, body := range map[string]string{"empty": "", "not json": "x", "no field": "{}", "empty field": `{"device":""}`} {
		if rec := w.post("/api/devices/session", "", body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", name, rec.Code)
		}
	}
}

func TestSessionIsRateLimitedPerAddressAndPerDevice(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	w.svc.Limits.SessionIP, w.svc.Limits.SessionID = newBudget(5), newBudget(3)
	// Three guesses at one device id use its budget; the fourth is refused even with the right secret.
	for i := 0; i < 3; i++ {
		if rec := w.session(idOf(device) + ".guess"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("guess %d = %d", i, rec.Code)
		}
	}
	if rec := w.session(device); rec.Code != http.StatusTooManyRequests {
		t.Errorf("4th call for one device = %d, want 429", rec.Code)
	}
	// Other ids still pass until the address budget (5) is used up.
	if rec := w.session("another.guess"); rec.Code != http.StatusUnauthorized {
		t.Errorf("another device id = %d, want 401", rec.Code)
	}
	if rec := w.session("third.guess"); rec.Code != http.StatusTooManyRequests {
		t.Errorf("6th call from one address = %d, want 429", rec.Code)
	}
}

func TestDevicesAreListedRenamedAndRevokedByTheirOwner(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	_, _, _ = w.pw.Create(w.alice.Id, "Laptop")
	rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/app-passwords", Token: w.aliceTok})
	var list []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || len(list) != 2 {
		t.Fatalf("list = %d %s", rec.Code, rec.Body.String())
	}
	kinds := map[string]map[string]any{}
	for _, row := range list {
		kinds[row["kind"].(string)] = row
	}
	d := kinds["device"]
	if d == nil || kinds["dav"] == nil || d["name"] != "Pixel" || d["platform"] != "Android 15" || d["model"] != "Pixel 9" || d["grantId"] == "" || d["id"] != idOf(device) {
		t.Errorf("list = %v", list)
	}
	if _, leaked := d["hash"]; leaked {
		t.Error("the hash is in the list")
	}
	if rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/app-passwords", Token: w.bobTok}); rec.Body.String() != "[]" {
		t.Errorf("bob sees %s", rec.Body.String())
	}

	patch := func(token, id, body string) int {
		return w.s.Do(testutil.Request{Method: http.MethodPatch, URL: "/api/app-passwords/" + id, Token: token, Body: body}).Code
	}
	if c := patch(w.aliceTok, idOf(device), `{"name":"Renamed"}`); c != http.StatusNoContent {
		t.Errorf("rename = %d", c)
	}
	if c := patch(w.bobTok, idOf(device), `{"name":"Stolen"}`); c != http.StatusNotFound {
		t.Errorf("another person's rename = %d, want 404", c)
	}
	for name, body := range map[string]string{"empty": `{"name":" "}`, "long": `{"name":"` + fmt.Sprintf("%0101d", 1) + `"}`} {
		if c := patch(w.aliceTok, idOf(device), body); c != http.StatusBadRequest {
			t.Errorf("rename to %s = %d, want 400", name, c)
		}
	}
	if n := w.count("SELECT COUNT(*) FROM app_passwords WHERE name = 'Renamed'"); n != 1 {
		t.Error("the rename did not stick")
	}

	del := func(token string) int {
		return w.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + idOf(device), Token: token}).Code
	}
	if c := del(w.bobTok); c != http.StatusNotFound {
		t.Errorf("another person's revoke = %d, want 404", c)
	}
	if rec := w.session(device); rec.Code != http.StatusOK {
		t.Fatalf("still linked, session = %d", rec.Code)
	}
	if c := del(w.aliceTok); c != http.StatusNoContent {
		t.Errorf("revoke = %d", c)
	}
	if rec := w.session(device); rec.Code != http.StatusUnauthorized {
		t.Errorf("session after revoke = %d, want 401", rec.Code)
	}
}

func TestSessionChecksAreCappedAtOnce(t *testing.T) {
	w := newWorld(t)
	device := w.link(w.aliceTok, "Pixel")
	w.svc.MaxChecks, w.svc.CheckWait = 1, 20*time.Millisecond
	in, hold := make(chan struct{}, 1), make(chan struct{})
	w.svc.CheckHook = func() {
		select {
		case in <- struct{}{}:
			<-hold // the first check keeps the only slot
		default:
		}
	}
	first := make(chan int, 1)
	go func() { first <- w.session(device).Code }()
	<-in
	rec := w.session(device)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Errorf("with the slot busy = %d (Retry-After %q), want 429 with Retry-After", rec.Code, rec.Header().Get("Retry-After"))
	}
	close(hold)
	if code := <-first; code != http.StatusOK {
		t.Errorf("the check that held the slot = %d, want 200", code)
	}
	if rec := w.session(device); rec.Code != http.StatusOK {
		t.Errorf("after the slot is free = %d, want 200", rec.Code)
	}
}

// A revoked device loses its session at once, not when its token (up to SessionTTL) runs out.
func TestRevokedDeviceSessionStopsWorkingAtOnce(t *testing.T) {
	w := newWorld(t)
	claimed := w.obj(w.claim(w.grant(w.aliceTok, "{}"), "", "Pixel"))
	device := claimed["device"].(string)
	fromSession := w.obj(w.session(device))["token"].(string)
	list := func(token string) *httptest.ResponseRecorder {
		return w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/app-passwords", Token: token})
	}
	for name, token := range map[string]string{"claim": claimed["token"].(string), "session": fromSession} {
		if rec := list(token); rec.Code != http.StatusOK {
			t.Fatalf("%s token before the revoke = %d %s", name, rec.Code, rec.Body.String())
		}
	}
	if rec := w.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + idOf(device), Token: w.aliceTok}); rec.Code != http.StatusNoContent {
		t.Fatalf("revoke = %d", rec.Code)
	}
	for name, token := range map[string]string{"claim": claimed["token"].(string), "session": fromSession} {
		rec := list(token)
		if rec.Code != http.StatusUnauthorized || rec.Header().Get(devices.RemovedHeader) != devices.RemovedValue {
			t.Errorf("%s token after the revoke = %d (%q), want 401 with the removed mark", name, rec.Code, rec.Header().Get(devices.RemovedHeader))
		}
	}
	if rec := list(w.aliceTok); rec.Code != http.StatusOK {
		t.Errorf("the person's own session after the revoke = %d", rec.Code)
	}
}
