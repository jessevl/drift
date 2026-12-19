// @file grants_test.go
// @description Grants and claims: who may make a grant, what is stored, expiry on a fake clock, single use and the claim race, the challenge and verifier matrix, one 400 for every failed claim, the 50 limit, and the claim answer.
package devices_test

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"drift/internal/devices"
	"drift/internal/testutil"
	"drift/internal/webdav"
)

const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk" // RFC 7636's example

func TestGrantNeedsASignedInPerson(t *testing.T) {
	w := newWorld(t)
	if rec := w.post("/api/devices/grants", "", "{}"); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous grant = %d, want 401", rec.Code)
	}
	rec := w.post("/api/devices/grants", w.aliceTok, `{"name":"Pixel"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("grant = %d %s", rec.Code, rec.Body.String())
	}
	out := w.obj(rec)
	code, _ := out["code"].(string)
	if len(code) != 43 {
		t.Errorf("code %q: want 43 URL-safe characters (256 bits)", code)
	}
	if out["id"] == "" || out["server"] == "" {
		t.Errorf("answer lacks id or server: %v", out)
	}
	if want := w.clock().Add(devices.GrantTTL).Format("2006-01-02T15:04:05Z"); out["expires"] != want {
		t.Errorf("expires = %v, want %s", out["expires"], want)
	}
}

func TestGrantServerIsThePublicURLOrTheRequestOrigin(t *testing.T) {
	w := newWorld(t)
	rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/grants", Token: w.aliceTok, Body: "{}", Headers: map[string]string{"Origin": "https://drift.example.net"}})
	if got := w.obj(rec)["server"]; got != "https://drift.example.net" {
		t.Errorf("server = %v, want the request origin", got)
	}
	w.svc.PublicURL = "https://public.example.org"
	rec = w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/devices/grants", Token: w.aliceTok, Body: "{}", Headers: map[string]string{"Origin": "https://drift.example.net"}})
	if got := w.obj(rec)["server"]; got != "https://public.example.org" {
		t.Errorf("server = %v, want DRIFT_PUBLIC_URL", got)
	}
}

func TestGrantStoresOnlyTheHashOfTheCode(t *testing.T) {
	w := newWorld(t)
	code := w.grant(w.aliceTok, `{"challenge":"`+devices.ChallengeOf(verifier)+`"}`)
	sum := sha256.Sum256([]byte(code))
	if n := w.count("SELECT COUNT(*) FROM device_grants WHERE codeHash = {:h}", "h", hex.EncodeToString(sum[:])); n != 1 {
		t.Errorf("grants with the code's SHA-256 = %d, want 1", n)
	}
	var stored string
	if err := w.s.App.DB().NewQuery("SELECT json_group_array(json_object('c', codeHash, 'n', name, 'ch', challenge)) FROM device_grants").Row(&stored); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(stored, code) {
		t.Error("the plain code is stored")
	}
}

func TestGrantValidation(t *testing.T) {
	w := newWorld(t)
	for name, body := range map[string]string{
		"short challenge": `{"challenge":"abc"}`,
		"padded":          `{"challenge":"` + devices.ChallengeOf(verifier) + `="}`,
		"bad alphabet":    `{"challenge":"` + strings.Repeat("+", 43) + `"}`,
		"long name":       `{"name":"` + strings.Repeat("x", 101) + `"}`,
		"not json":        `nope`,
	} {
		if rec := w.post("/api/devices/grants", w.aliceTok, body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", name, rec.Code)
		}
	}
}

func TestAtMostFiveOpenGrantsAndExpiredOnesGo(t *testing.T) {
	w := newWorld(t)
	var codes []string
	for i := 0; i < 7; i++ {
		codes = append(codes, w.grant(w.aliceTok, "{}"))
		w.advance(time.Second) // creation order is the drop order
	}
	if n := w.count("SELECT COUNT(*) FROM device_grants WHERE user = {:u}", "u", w.alice.Id); n != devices.MaxOpenGrants {
		t.Errorf("open grants = %d, want %d", n, devices.MaxOpenGrants)
	}
	if rec := w.claim(codes[0], "", "Old"); rec.Code != http.StatusBadRequest {
		t.Errorf("the oldest grant still claims: %d", rec.Code)
	}
	if rec := w.claim(codes[6], "", "New"); rec.Code != http.StatusOK {
		t.Errorf("the newest grant = %d %s", rec.Code, rec.Body.String())
	}
	w.grant(w.bobTok, "{}")
	if n := w.count("SELECT COUNT(*) FROM device_grants WHERE user = {:u}", "u", w.bob.Id); n != 1 {
		t.Errorf("another person's grants were touched: bob has %d", n)
	}
	w.advance(devices.GrantTTL + time.Minute)
	w.grant(w.aliceTok, "{}")
	if n := w.count("SELECT COUNT(*) FROM device_grants WHERE user = {:u}", "u", w.alice.Id); n != 1 {
		t.Errorf("after expiry only the new grant should remain, got %d", n)
	}
}

func TestClaimAnswersOnceWithTheSessionShape(t *testing.T) {
	w := newWorld(t)
	code := w.grant(w.aliceTok, `{"name":"Grant name"}`)
	rec := w.claim(code, "", "Jelle's Pixel")
	if rec.Code != http.StatusOK {
		t.Fatalf("claim = %d %s", rec.Code, rec.Body.String())
	}
	out := w.obj(rec)
	device, _ := out["device"].(string)
	if id, secret, ok := strings.Cut(device, "."); !ok || id == "" || len(secret) < 20 {
		t.Errorf("device = %q, want <id>.<secret>", device)
	}
	if out["token"] == "" || out["record"] == nil {
		t.Errorf("claim answer lacks token or record: %v", out)
	}
	if srv, _ := out["server"].(map[string]any); srv["name"] != "Test Drift" || srv["version"] != "9.9.9" {
		t.Errorf("server = %v", out["server"])
	}
	if rec := w.post("/api/collections/users/auth-refresh", out["token"].(string), ""); rec.Code != http.StatusOK {
		t.Errorf("the claim's token is not a working session: %d", rec.Code)
	}
	var row struct {
		Kind, Name, Platform, Model, GrantID, User string
	}
	err := w.s.App.DB().NewQuery("SELECT kind, name, platform, model, grantId, user FROM app_passwords WHERE id = {:id}").Bind(map[string]any{"id": idOf(device)}).Row(&row.Kind, &row.Name, &row.Platform, &row.Model, &row.GrantID, &row.User)
	if err != nil {
		t.Fatal(err)
	}
	if row.Kind != "device" || row.Name != "Jelle's Pixel" || row.Platform != "Android 15" || row.Model != "Pixel 9" || row.User != w.alice.Id || row.GrantID == "" {
		t.Errorf("device row = %+v", row)
	}
	if n := w.count("SELECT COUNT(*) FROM device_grants"); n != 0 {
		t.Errorf("the claimed grant is still stored (%d)", n)
	}
	if rec := w.claim(code, "", "Again"); rec.Code != http.StatusBadRequest {
		t.Errorf("a second claim = %d, want 400", rec.Code)
	}
}

func TestClaimTakesTheGrantsNameWhenNoneIsSent(t *testing.T) {
	w := newWorld(t)
	rec := w.post("/api/devices/claim", "", jsonBody(map[string]string{"code": w.grant(w.aliceTok, `{"name":"From the grant"}`)}))
	if rec.Code != http.StatusOK {
		t.Fatalf("claim = %d %s", rec.Code, rec.Body.String())
	}
	if n := w.count("SELECT COUNT(*) FROM app_passwords WHERE name = 'From the grant'"); n != 1 {
		t.Error("the grant's name was not used")
	}
	if rec := w.post("/api/devices/claim", "", jsonBody(map[string]string{"code": w.grant(w.aliceTok, "{}")})); rec.Code != http.StatusBadRequest {
		t.Errorf("no name anywhere = %d, want 400", rec.Code)
	}
}

func TestClaimExpiresAfterFiveMinutes(t *testing.T) {
	w := newWorld(t)
	early, late := w.grant(w.aliceTok, "{}"), w.grant(w.aliceTok, "{}")
	w.advance(devices.GrantTTL - time.Second)
	if rec := w.claim(early, "", "Just in time"); rec.Code != http.StatusOK {
		t.Errorf("claim at 4:59 = %d %s", rec.Code, rec.Body.String())
	}
	w.advance(2 * time.Second)
	if rec := w.claim(late, "", "Too late"); rec.Code != http.StatusBadRequest {
		t.Errorf("claim at 5:01 = %d, want 400", rec.Code)
	}
	if n := w.count("SELECT COUNT(*) FROM app_passwords WHERE name = 'Too late'"); n != 0 {
		t.Error("an expired grant made a device")
	}
}

func TestEveryFailedClaimAnswersTheSame400(t *testing.T) {
	w := newWorld(t)
	good := w.grant(w.aliceTok, `{"challenge":"`+devices.ChallengeOf(verifier)+`"}`)
	expired := w.grant(w.aliceTok, "{}")
	w.advance(devices.GrantTTL + time.Second)
	bodies := map[string]string{}
	for name, rec := range map[string]string{
		"unknown":        w.claim(strings.Repeat("A", 43), "", "x").Body.String(),
		"garbage":        w.claim("not a code", "", "x").Body.String(),
		"empty":          w.claim("", "", "x").Body.String(),
		"expired":        w.claim(expired, "", "x").Body.String(),
		"wrong verifier": w.claim(good, strings.Repeat("a", 43), "x").Body.String(),
		"no verifier":    w.claim(good, "", "x").Body.String(),
		"bad verifier":   w.claim(good, "short", "x").Body.String(),
	} {
		bodies[name] = rec
	}
	var first string
	for name, b := range bodies {
		if first == "" {
			first = b
		}
		if b != first {
			t.Errorf("%s answered %q, others %q: a failed claim must say one thing", name, b, first)
		}
	}
	for name, code := range map[string]int{"unknown": w.claim(strings.Repeat("A", 43), "", "x").Code, "wrong verifier": w.claim(good, strings.Repeat("a", 43), "x").Code} {
		if code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", name, code)
		}
	}
}

func TestChallengeAndVerifierMatrix(t *testing.T) {
	w := newWorld(t)
	code := w.grant(w.aliceTok, `{"challenge":"`+devices.ChallengeOf(verifier)+`"}`)
	if rec := w.claim(code, "", "Phone"); rec.Code != http.StatusBadRequest {
		t.Errorf("no verifier for a challenged grant = %d, want 400", rec.Code)
	}
	if rec := w.claim(code, "wrongwrongwrongwrongwrongwrongwrongwrongwrong", "Phone"); rec.Code != http.StatusBadRequest {
		t.Errorf("wrong verifier = %d, want 400", rec.Code)
	}
	// Failing did not use the grant up: the phone that holds the verifier still gets in.
	if rec := w.claim(code, verifier, "Phone"); rec.Code != http.StatusOK {
		t.Fatalf("right verifier = %d %s", rec.Code, rec.Body.String())
	}
	plain := w.grant(w.aliceTok, "{}")
	// A claim with a verifier cannot take a challenge-less grant, and does not use it up.
	if rec := w.claim(plain, verifier, "Phone 2"); rec.Code != http.StatusBadRequest {
		t.Errorf("a verifier on a grant without a challenge = %d, want 400", rec.Code)
	}
	if rec := w.claim(plain, "", "Phone 2"); rec.Code != http.StatusOK {
		t.Errorf("a grant without a challenge, no verifier: %d %s", rec.Code, rec.Body.String())
	}
}

func TestOneOfParallelClaimsWins(t *testing.T) {
	w := newWorld(t)
	code := w.grant(w.aliceTok, "{}")
	const racers = 8
	var wg sync.WaitGroup
	codes := make([]int, racers)
	for i := 0; i < racers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i] = w.claim(code, "", fmt.Sprintf("Racer %d", i)).Code
		}()
	}
	wg.Wait()
	wins := 0
	for _, c := range codes {
		if c == http.StatusOK {
			wins++
		} else if c != http.StatusBadRequest {
			t.Errorf("a losing claim answered %d, want 400", c)
		}
	}
	if wins != 1 {
		t.Errorf("%d claims won, want exactly 1 (%v)", wins, codes)
	}
	if n := w.count("SELECT COUNT(*) FROM app_passwords WHERE kind = 'device'"); n != 1 {
		t.Errorf("%d devices created, want 1", n)
	}
}

func TestAFullListIsAPlainErrorAndKeepsTheGrant(t *testing.T) {
	w := newWorld(t)
	_, hash, err := webdav.NewSecret() // one hash for all fifty: bcrypt is the slow part
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 50; i++ {
		if _, err := webdav.Insert(w.s.App, w.alice.Id, webdav.NewPassword{Name: fmt.Sprintf("Password %d", i)}, hash); err != nil {
			t.Fatal(err)
		}
	}
	code := w.grant(w.aliceTok, "{}")
	rec := w.claim(code, "", "One too many")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "At most 50") {
		t.Fatalf("claim on a full list = %d %s", rec.Code, rec.Body.String())
	}
	if rec := w.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + firstPassword(t, w), Token: w.aliceTok}); rec.Code != http.StatusNoContent {
		t.Fatalf("revoke = %d", rec.Code)
	}
	if rec := w.claim(code, "", "Now it fits"); rec.Code != http.StatusOK {
		t.Errorf("the grant should have survived the refusal: %d %s", rec.Code, rec.Body.String())
	}
}

func firstPassword(t *testing.T, w *world) string {
	t.Helper()
	var id string
	if err := w.s.App.DB().NewQuery("SELECT id FROM app_passwords WHERE user = {:u} LIMIT 1").Bind(map[string]any{"u": w.alice.Id}).Row(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestADisabledAccountsGrantDoesNotClaim(t *testing.T) {
	w := newWorld(t)
	code := w.grant(w.aliceTok, "{}")
	if _, err := w.s.App.DB().NewQuery("UPDATE users SET disabled = 1 WHERE id = {:u}").Bind(map[string]any{"u": w.alice.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if rec := w.claim(code, "", "Phone"); rec.Code != http.StatusBadRequest {
		t.Errorf("claim for a disabled account = %d, want 400", rec.Code)
	}
}

func TestClaimLimitsLengths(t *testing.T) {
	w := newWorld(t)
	code := w.grant(w.aliceTok, "{}")
	long := strings.Repeat("x", 101)
	for name, m := range map[string]map[string]string{
		"name": {"code": code, "name": long}, "platform": {"code": code, "name": "ok", "platform": long}, "model": {"code": code, "name": "ok", "model": long},
	} {
		if rec := w.post("/api/devices/claim", "", jsonBody(m)); rec.Code != http.StatusBadRequest {
			t.Errorf("%s of 101 characters = %d, want 400", name, rec.Code)
		}
	}
	if rec := w.post("/api/devices/claim", "", "nope"); rec.Code != http.StatusBadRequest {
		t.Errorf("not JSON = %d, want 400", rec.Code)
	}
	if rec := w.claim(code, "", "ok"); rec.Code != http.StatusOK {
		t.Errorf("the grant should still be there: %d", rec.Code)
	}
}

func TestClaimAndGrantAreRateLimited(t *testing.T) {
	w := newWorld(t)
	w.svc.Limits.ClaimIP, w.svc.Limits.GrantUser = newBudget(3), newBudget(2)
	for i := 0; i < 3; i++ {
		if rec := w.claim(strings.Repeat("B", 43), "", "x"); rec.Code != http.StatusBadRequest {
			t.Fatalf("attempt %d = %d", i+1, rec.Code)
		}
	}
	if rec := w.claim(strings.Repeat("B", 43), "", "x"); rec.Code != http.StatusTooManyRequests {
		t.Errorf("4th claim = %d, want 429", rec.Code)
	}
	w.grant(w.aliceTok, "{}")
	w.grant(w.aliceTok, "{}")
	if rec := w.post("/api/devices/grants", w.aliceTok, "{}"); rec.Code != http.StatusTooManyRequests {
		t.Errorf("3rd grant = %d, want 429", rec.Code)
	}
	if rec := w.post("/api/devices/grants", w.bobTok, "{}"); rec.Code != http.StatusOK {
		t.Errorf("another person shares no grant budget: %d", rec.Code)
	}
}
