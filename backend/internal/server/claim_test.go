// @file claim_test.go
// @description Tests Yard's setup claim end to end through the wired server: 404 without a token, the token check and its 429, field validation that leaves the claim unspent, the single-use hashed one-hour link, 409 once spent, registration closed until then, the log mask and the trusted proxy headers.
package server

import (
	"bytes"
	"log"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/config"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

const claimToken = "5e1f0f8b3a6c4d2e9a7b1c0d8e6f4a2b3c5d7e9f1a0b2c4d6e8f0a1b3c5d7e9f"

const claimBody = `{"household":{"name":"Verbeek","timeZone":"Europe/Amsterdam"},"admin":{"name":"Jelle","email":"jelle@example.com"},"publicUrl":"https://drift.example.org/"}`

func claimServer(t *testing.T, token string) *testutil.Server {
	t.Helper()
	return newTestServer(t, config.Config{SetupToken: token})
}

func doClaim(t *testing.T, s *testutil.Server, token, body string) (int, map[string]any) {
	t.Helper()
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/setup/claim", Body: body, Headers: map[string]string{"X-Setup-Token": token}})
	var out map[string]any
	if rec.Body.Len() > 0 {
		out = decode(t, rec)
	}
	return rec.Code, out
}

func linkSecret(t *testing.T, out map[string]any) string {
	t.Helper()
	url, _ := out["url"].(string)
	const prefix = "https://drift.example.org/claim/"
	if !strings.HasPrefix(url, prefix) {
		t.Fatalf("url %q does not start with the public URL and /claim/", url)
	}
	return strings.TrimPrefix(url, prefix)
}

func userCount(t *testing.T, s *testutil.Server) int {
	t.Helper()
	var n int
	if err := s.App.DB().NewQuery(`SELECT COUNT(*) FROM users`).Row(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestClaimWithoutATokenIs404AndRegistrationIsAsBefore(t *testing.T) {
	s := claimServer(t, "")
	if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusNotFound {
		t.Fatalf("claim without DRIFT_SETUP_TOKEN: %d, want 404", code)
	}
	if code, _ := doClaim(t, s, "", claimBody); code != http.StatusNotFound {
		t.Fatalf("claim without any token: %d, want 404", code)
	}
	signup := `{"email":"new@example.com","password":"password1234","passwordConfirm":"password1234"}`
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Body: signup}); rec.Code != http.StatusForbidden {
		t.Fatalf("signup before the owner exists: %d, want 403", rec.Code)
	}
	makeOwner(t, s, "owner@example.com")
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Body: signup}); rec.Code != http.StatusOK {
		t.Fatalf("signup with no token set: %d, want 200", rec.Code)
	}
	if open := decode(t, s.Get("/api/config", ""))["registrationOpen"]; open != true {
		t.Fatalf("registrationOpen %v, want true", open)
	}
}

func TestClaimNeedsTheRightToken(t *testing.T) {
	s := claimServer(t, claimToken)
	for _, tok := range []string{"", "wrong", claimToken + "0", strings.ToUpper(claimToken), claimToken[:63]} {
		if code, _ := doClaim(t, s, tok, claimBody); code != http.StatusUnauthorized {
			t.Fatalf("token %q: %d, want 401", tok, code)
		}
	}
	if n := userCount(t, s); n != 0 {
		t.Fatalf("%d users after refused claims", n)
	}
}

func TestClaimBlocksForAMinuteAfterFiveWrongTokens(t *testing.T) {
	s := claimServer(t, claimToken)
	for i := 0; i < 5; i++ {
		if code, _ := doClaim(t, s, "wrong", claimBody); code != http.StatusUnauthorized {
			t.Fatalf("try %d: %d, want 401", i+1, code)
		}
	}
	// Even the right token is refused while the block lasts.
	if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusTooManyRequests {
		t.Fatalf("after five wrong tokens: %d, want 429", code)
	}
	if n := userCount(t, s); n != 0 {
		t.Fatalf("%d users created while blocked", n)
	}
}

func TestClaimRejectsBadFieldsAndDoesNotSpendTheToken(t *testing.T) {
	s := claimServer(t, claimToken)
	bad := map[string]string{
		"household.name":     `{"household":{"name":"","timeZone":"Europe/Amsterdam"},"admin":{"name":"J","email":"j@example.com"},"publicUrl":"https://d.example.org"}`,
		"household.timeZone": `{"household":{"name":"H","timeZone":"Mars/Base"},"admin":{"name":"J","email":"j@example.com"},"publicUrl":"https://d.example.org"}`,
		"admin.name":         `{"household":{"name":"H","timeZone":"UTC"},"admin":{"name":" ","email":"j@example.com"},"publicUrl":"https://d.example.org"}`,
		"admin.email":        `{"household":{"name":"H","timeZone":"UTC"},"admin":{"name":"J","email":"not-an-address"},"publicUrl":"https://d.example.org"}`,
		"publicUrl":          `{"household":{"name":"H","timeZone":"UTC"},"admin":{"name":"J","email":"j@example.com"},"publicUrl":"ftp://d.example.org"}`,
	}
	for field, body := range bad {
		code, out := doClaim(t, s, claimToken, body)
		if code != http.StatusBadRequest {
			t.Fatalf("%s: %d, want 400", field, code)
		}
		if data, _ := out["data"].(map[string]any); data[field] == nil {
			t.Errorf("%s: data %v does not name the field", field, out["data"])
		}
	}
	if code, _ := doClaim(t, s, claimToken, "not json"); code != http.StatusBadRequest {
		t.Fatalf("not json: %d, want 400", code)
	}
	if code, _ := doClaim(t, s, claimToken, `{"x":"`+strings.Repeat("a", 5000)+`"}`); code != http.StatusBadRequest {
		t.Fatalf("body over 4 KiB: %d, want 400", code)
	}
	if n := userCount(t, s); n != 0 {
		t.Fatalf("%d users after refused bodies", n)
	}
	if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusOK {
		t.Fatalf("a valid claim after the refused ones: %d, want 200 (the token was spent by a 400)", code)
	}
}

func TestClaimMakesTheFirstUserAndAWorkspaceAndThenIs409OnceAPasswordIsSet(t *testing.T) {
	s := claimServer(t, claimToken)
	code, out := doClaim(t, s, claimToken, claimBody)
	if code != http.StatusOK {
		t.Fatalf("claim: %d %v", code, out)
	}
	if _, err := time.Parse(time.RFC3339, out["expiresAt"].(string)); err != nil || !strings.HasSuffix(out["expiresAt"].(string), "Z") {
		t.Fatalf("expiresAt %v is not RFC 3339 in UTC", out["expiresAt"])
	}
	user, err := s.App.FindAuthRecordByEmail("users", "jelle@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if user.GetString("name") != "Jelle" || user.GetString("timezone") != "Europe/Amsterdam" || !user.Verified() {
		t.Fatalf("user not as claimed: %v", user.PublicExport())
	}
	// The owner keeps "Personal" and owns a real shared workspace named after the household.
	ws, err := s.App.FindRecordById("workspaces", user.GetString("defaultWorkspace"))
	if err != nil || ws.GetString("name") != "Personal" || !ws.GetBool("isPersonal") {
		t.Fatalf("personal workspace %v, err %v", ws, err)
	}
	house, err := s.App.FindFirstRecordByData("workspaces", "isHousehold", true)
	if err != nil || house.GetString("name") != "Verbeek" || house.GetBool("isPersonal") || house.GetString("owner") != user.Id {
		t.Fatalf("household workspace %v, err %v", house, err)
	}
	if ok, err := workspaces.HasRole(s.App, user.Id, house.Id, workspaces.RoleOwner); err != nil || !ok {
		t.Fatalf("the owner is not the household's owner: %v %v", ok, err)
	}
	// Not spent until the password is set: the claim is open and a repeat is a refresh.
	if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusOK {
		t.Fatalf("repeat while open: %d, want 200", code)
	}
	acceptLink(t, s, claimToken, claimBody)
	// Spent: every later call is 409, with the right token too.
	for i := 0; i < 2; i++ {
		if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusConflict {
			t.Fatalf("second claim: %d, want 409", code)
		}
	}
	if n := userCount(t, s); n != 1 {
		t.Fatalf("%d users, want 1", n)
	}
}

func TestClaimLinkIsStoredOnlyAsAHashLastsAnHourAndWorksOnce(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	secret := linkSecret(t, out)
	if len(secret) < 43 { // 32 bytes, base64url
		t.Fatalf("secret %q is shorter than 32 bytes", secret)
	}

	var stored string
	var expires int64
	if err := s.App.DB().NewQuery(`SELECT tokenHash, expiresAt FROM setup_claims`).Row(&stored, &expires); err != nil {
		t.Fatal(err)
	}
	if stored == secret || strings.Contains(stored, secret) || len(stored) != 64 {
		t.Fatalf("stored %q is not a SHA-256 hex of the secret", stored)
	}
	if d := time.Until(time.Unix(expires, 0)); d < 59*time.Minute || d > time.Hour {
		t.Fatalf("link lasts %v, want one hour", d)
	}

	info := s.Get("/api/claim/"+secret, "")
	if info.Code != http.StatusOK {
		t.Fatalf("open the link: %d", info.Code)
	}
	if person, _ := decode(t, info)["person"].(map[string]any); person["email"] != "jelle@example.com" {
		t.Fatalf("link shows %v", person)
	}
	accept := func(password string) (int, string) {
		rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: `{"password":"` + password + `"}`})
		return rec.Code, rec.Body.String()
	}
	if code, _ := accept("short"); code != http.StatusBadRequest {
		t.Fatalf("short password: %d, want 400 (and the link stays open)", code)
	}
	if code, body := accept("a long enough password"); code != http.StatusOK || !strings.Contains(body, `"token"`) {
		t.Fatalf("accept: %d %s", code, body)
	}
	if code, _ := accept("another long password"); code != http.StatusNotFound {
		t.Fatalf("second use: %d, want 404", code)
	}
	if rec := s.Get("/api/claim/"+secret, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("open a used link: %d, want 404", rec.Code)
	}
	login := `{"identity":"jelle@example.com","password":"a long enough password"}`
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/auth-with-password", Body: login}); rec.Code != http.StatusOK {
		t.Fatalf("sign in with the chosen password: %d", rec.Code)
	}
}

func TestClaimPasswordIsLimitedTo71Bytes(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	secret := linkSecret(t, out)
	accept := func(password string) (int, string) {
		rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: `{"password":"` + password + `"}`})
		return rec.Code, rec.Body.String()
	}
	for name, pw := range map[string]string{"72 ascii bytes": strings.Repeat("a", 72), "36 x e-acute is 72 bytes": strings.Repeat("é", 36)} {
		code, body := accept(pw)
		if code != http.StatusBadRequest || !strings.Contains(body, `"password"`) || !strings.Contains(body, "71 bytes") {
			t.Fatalf("%s: %d %s, want 400 with the password field error", name, code, body)
		}
	}
	if code, body := accept(strings.Repeat("a", 71)); code != http.StatusOK {
		t.Fatalf("71 bytes: %d %s, want 200 (the refused ones left the link open)", code, body)
	}
}

func TestClaimLinkExpiresAfterAnHour(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	secret := linkSecret(t, out)
	if _, err := s.App.DB().NewQuery(`UPDATE setup_claims SET expiresAt = {:t}`).Bind(map[string]any{"t": time.Now().Add(-time.Second).Unix()}).Execute(); err != nil {
		t.Fatal(err)
	}
	if rec := s.Get("/api/claim/"+secret, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("expired link: %d, want 404", rec.Code)
	}
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: `{"password":"a long enough password"}`})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("accept on an expired link: %d, want 404", rec.Code)
	}
}

func TestUnknownClaimLinkIs404(t *testing.T) {
	s := claimServer(t, claimToken)
	if rec := s.Get("/api/claim/nonsense", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown link: %d, want 404", rec.Code)
	}
}

func TestRegistrationIsClosedUnderYardUntilTheClaimIsSpent(t *testing.T) {
	s := claimServer(t, claimToken)
	signup := `{"email":"new@example.com","password":"password1234","passwordConfirm":"password1234"}`
	post := func() int {
		return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Body: signup}).Code
	}
	if code := post(); code != http.StatusForbidden {
		t.Fatalf("signup before the claim: %d, want 403", code)
	}
	if open := decode(t, s.Get("/api/config", ""))["registrationOpen"]; open != false {
		t.Fatalf("registrationOpen before the claim: %v, want false", open)
	}
	if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusOK {
		t.Fatalf("claim: %d", code)
	}
	// Made but not accepted: the claim is open, so registration stays closed.
	if open := decode(t, s.Get("/api/config", ""))["registrationOpen"]; open != false {
		t.Fatalf("registrationOpen while the claim is open: %v, want false", open)
	}
	if code := post(); code != http.StatusForbidden {
		t.Fatalf("signup while the claim is open: %d, want 403", code)
	}
	acceptLink(t, s, claimToken, claimBody)
	if open := decode(t, s.Get("/api/config", ""))["registrationOpen"]; open != true {
		t.Fatalf("registrationOpen after the password: %v, want true", open)
	}
	if code := post(); code != http.StatusOK {
		t.Fatalf("signup after the password: %d, want 200 (DRIFT_REGISTRATION_CLOSED is not set)", code)
	}
}

func TestRegistrationClosedFlagStillHoldsAfterTheClaim(t *testing.T) {
	s := newTestServer(t, config.Config{SetupToken: claimToken, RegistrationClosed: true})
	acceptLink(t, s, claimToken, claimBody)
	signup := `{"email":"new@example.com","password":"password1234","passwordConfirm":"password1234"}`
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/collections/users/records", Body: signup}); rec.Code != http.StatusForbidden {
		t.Fatalf("signup with DRIFT_REGISTRATION_CLOSED: %d, want 403", rec.Code)
	}
}

func TestClaimLinksAreMaskedInTheLog(t *testing.T) {
	for in, want := range map[string]string{
		"/claim/abcDEF_-123":                       "/claim/[token]",
		"/api/claim/abcDEF_-123/accept":            "/api/claim/[token]/accept",
		"GET /api/claim/abc?x=1":                   "GET /api/claim/[token]?x=1",
		"https://d.example.org/claim/Zm9v referer": "https://d.example.org/claim/[token] referer",
		"/api/health":                              "/api/health",
	} {
		if got := maskTokens(in); got != want {
			t.Errorf("maskTokens(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestTrustedProxyHeadersAreAppliedToPocketBase(t *testing.T) {
	s := newTestServerWith(t, config.Config{TrustedProxyHeaders: "X-Forwarded-For, X-Real-IP"}, func(app *tests.TestApp) {
		if err := applyPublicURL(app, config.Config{TrustedProxyHeaders: "X-Forwarded-For, X-Real-IP"}); err != nil {
			t.Fatal(err)
		}
	})
	got := s.App.Settings().TrustedProxy.Headers
	if len(got) != 2 || got[0] != "X-Forwarded-For" || got[1] != "X-Real-IP" {
		t.Fatalf("trusted proxy headers %v", got)
	}
}

// acceptLink makes the claim and sets the admin's password through its link: the claim is then spent.
func acceptLink(t *testing.T, s *testutil.Server, token, body string) string {
	t.Helper()
	code, out := doClaim(t, s, token, body)
	if code != http.StatusOK {
		t.Fatalf("claim: %d %v", code, out)
	}
	secret := linkSecret(t, out)
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: `{"password":"a long enough password"}`})
	if rec.Code != http.StatusOK {
		t.Fatalf("accept: %d %s", rec.Code, rec.Body.String())
	}
	return secret
}

func TestClaimRefreshGivesAFreshLinkBeforeAcceptance(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	first := linkSecret(t, out)
	code, out := doClaim(t, s, claimToken, claimBody)
	if code != http.StatusOK {
		t.Fatalf("refresh: %d, want 200", code)
	}
	second := linkSecret(t, out)
	if first == second {
		t.Fatal("the refresh answered with the same link")
	}
	if _, err := time.Parse(time.RFC3339, out["expiresAt"].(string)); err != nil {
		t.Fatalf("expiresAt: %v", err)
	}
	if n := userCount(t, s); n != 1 {
		t.Fatalf("%d users, want 1", n)
	}
	var rows int
	var stored string
	if err := s.App.DB().NewQuery(`SELECT COUNT(*), MAX(tokenHash) FROM setup_claims`).Row(&rows, &stored); err != nil || rows != 1 || stored == second {
		t.Fatalf("setup_claims rows %d, stored %q, err %v: want one hashed row", rows, stored, err)
	}
	// An expired link is refreshed too.
	if _, err := s.App.DB().NewQuery(`UPDATE setup_claims SET expiresAt = {:t}`).Bind(map[string]any{"t": time.Now().Add(-time.Second).Unix()}).Execute(); err != nil {
		t.Fatal(err)
	}
	code, out = doClaim(t, s, claimToken, claimBody)
	if code != http.StatusOK {
		t.Fatalf("refresh after expiry: %d, want 200", code)
	}
	if rec := s.Get("/api/claim/"+linkSecret(t, out), ""); rec.Code != http.StatusOK {
		t.Fatalf("open the refreshed link: %d", rec.Code)
	}
}

func TestClaimRefreshStopsTheOldLink(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	first := linkSecret(t, out)
	_, out = doClaim(t, s, claimToken, claimBody)
	second := linkSecret(t, out)
	if rec := s.Get("/api/claim/"+first, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("open the old link: %d, want 404", rec.Code)
	}
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + first + "/accept", Body: `{"password":"a long enough password"}`})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("accept on the old link: %d, want 404", rec.Code)
	}
	rec = s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + second + "/accept", Body: `{"password":"a long enough password"}`})
	if rec.Code != http.StatusOK {
		t.Fatalf("accept on the fresh link: %d, want 200", rec.Code)
	}
}

func TestClaimIs409ForEveryCallOnceThePasswordIsSet(t *testing.T) {
	s := claimServer(t, claimToken)
	acceptLink(t, s, claimToken, claimBody)
	for _, body := range []string{claimBody, strings.Replace(claimBody, "Jelle", "Other", 1)} {
		if code, _ := doClaim(t, s, claimToken, body); code != http.StatusConflict {
			t.Fatalf("after acceptance: %d, want 409", code)
		}
	}
	if n := userCount(t, s); n != 1 {
		t.Fatalf("%d users, want 1", n)
	}
}

func TestClaimRefreshWithAnotherBodyIs409(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	first := linkSecret(t, out)
	for _, other := range []string{
		strings.Replace(claimBody, "Verbeek", "Someone Else", 1),
		strings.Replace(claimBody, "Europe/Amsterdam", "UTC", 1),
		strings.Replace(claimBody, "Jelle", "Other", 1),
		strings.Replace(claimBody, "jelle@example.com", "other@example.com", 1),
	} {
		if code, _ := doClaim(t, s, claimToken, other); code != http.StatusConflict {
			t.Fatalf("different body: %d, want 409", code)
		}
	}
	if rec := s.Get("/api/claim/"+first, ""); rec.Code != http.StatusOK {
		t.Fatalf("the first link after refused refreshes: %d, want 200", rec.Code)
	}
}

func TestClaimWritesNothingToTheLogs(t *testing.T) {
	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	first := linkSecret(t, out)
	_, out = doClaim(t, s, claimToken, claimBody)
	second := linkSecret(t, out)
	doClaim(t, s, claimToken, strings.Replace(claimBody, "Jelle", "Other", 1))
	for _, secret := range []string{claimToken, first, second} {
		if strings.Contains(buf.String(), secret) {
			t.Fatalf("a secret reached the logs: %q", secret)
		}
	}
}

// Under Yard nobody has a password: the claim page asks for none, accept spends the link and signs the owner in, and a
// password in the body is ignored (the owner keeps the random one from the claim, so a password sign-in never works).
func TestManagedClaimAcceptsWithoutAPasswordAndIgnoresOneSent(t *testing.T) {
	for name, body := range map[string]string{"no body": `{}`, "password sent": `{"password":"a long enough password"}`} {
		t.Run(name, func(t *testing.T) {
			s := newTestServer(t, config.Config{SetupToken: claimToken, YardURL: "https://yard.example.org", SuiteSecret: "0123456789abcdef0123456789abcdef"})
			_, out := doClaim(t, s, claimToken, claimBody)
			secret := linkSecret(t, out)
			rec := s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/claim/" + secret})
			if got := decode(t, rec); got["managed"] != true {
				t.Fatalf("claim GET %v, want managed true", got)
			}
			rec = s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: body})
			if rec.Code != http.StatusOK || decode(t, rec)["token"] == nil {
				t.Fatalf("accept: %d %s, want 200 with a session", rec.Code, rec.Body.String())
			}
			if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: body}); rec.Code != http.StatusNotFound {
				t.Fatalf("second use: %d, want 404", rec.Code)
			}
			if code, _ := doClaim(t, s, claimToken, claimBody); code != http.StatusConflict {
				t.Fatalf("claim after accept: %d, want 409", code)
			}
			user, err := s.App.FindAuthRecordByEmail("users", "jelle@example.com")
			if err != nil || user.ValidatePassword("a long enough password") {
				t.Fatalf("the sent password must not be set (err %v)", err)
			}
		})
	}
}

func TestStandaloneClaimAcceptStillNeedsAPassword(t *testing.T) {
	s := claimServer(t, claimToken)
	_, out := doClaim(t, s, claimToken, claimBody)
	secret := linkSecret(t, out)
	if rec := s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/claim/" + secret}); decode(t, rec)["managed"] != false {
		t.Fatalf("standalone claim GET says managed")
	}
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/claim/" + secret + "/accept", Body: `{}`}); rec.Code != http.StatusBadRequest {
		t.Fatalf("no password: %d, want 400", rec.Code)
	}
}

// maskTokens is the log mask, for the table above.
func maskTokens(s string) string { return logMask.Mask(s) }
