// @file devices.go
// @description Devices: an app password of kind `device` that may also open an API session. This file holds the service, its limits and the helpers shared by the three routes: POST /api/devices/grants, /claim and /session.
// Used by: internal/server (RegisterRoutes). Contract: docs/api/devices.md.
//
// A phone is linked once (a signed-in person makes a one-time grant; the phone claims it and receives a device secret)
// and then trades the secret for a normal PocketBase auth token whenever its token ran out. The secret is the app
// password of internal/webdav, so its hashing, its 50-per-account limit, listing, renaming and revocation are shared;
// what is new here is only the grant, the claim and the session.
package devices

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/webdav"
)

const (
	// GrantTTL is how long a link code can be claimed.
	GrantTTL = 5 * time.Minute
	// SessionTTL is how long the token of a device session works. It is short and cannot be renewed (a static token:
	// PocketBase's auth-refresh hands it back unchanged), so a removed device is out within this time; a renewable
	// five-day token could be refreshed for ever by a phone that was removed. The phone asks for a new session with
	// its secret instead, which a removed device no longer can.
	SessionTTL = time.Hour
	// MaxOpenGrants is how many unclaimed grants one person keeps; a newer one drops the oldest.
	MaxOpenGrants = 5
	// maxBody bounds what the public routes read.
	maxBody = 16 << 10
	// dbTime is how PocketBase stores a date; it sorts as text.
	dbTime = "2006-01-02 15:04:05.000Z"
)

// Limiter is the part of the server's rate limiter the routes need.
type Limiter interface{ Allow(key string) bool }

// Limits are the rate limiters of the routes; every field is required.
type Limits struct {
	// SessionIP bounds session calls of one address, SessionID those naming one device id.
	SessionIP, SessionID Limiter
	// ClaimIP bounds claim calls of one address.
	ClaimIP Limiter
	// GrantUser bounds the grants one signed-in person makes.
	GrantUser Limiter
}

// Service answers the device routes.
type Service struct {
	Passwords *webdav.Passwords
	Limits    Limits
	// PublicURL is DRIFT_PUBLIC_URL ("" when unset): what the phone is told to call. Without it the address the
	// request came to is used.
	PublicURL string
	// Info names the server for a claim answer.
	Info func(e *core.RequestEvent) (name, version string)
	// Now is the clock (tests move it).
	Now func() time.Time

	// MaxChecks caps the secret checks (bcrypt) running at once across all callers; 0 means 4. A caller that finds
	// every slot busy waits up to CheckWait (0 means 2 seconds) and then gets a 429 with Retry-After.
	MaxChecks int
	CheckWait time.Duration
	// CheckHook runs inside a slot, before the check (tests hold a slot with it).
	CheckHook func()

	slotsOnce sync.Once
	slots     chan struct{}
}

// acquire takes a check slot; the returned func gives it back.
func (s *Service) acquire(ctx context.Context) (func(), bool) {
	s.slotsOnce.Do(func() {
		n := s.MaxChecks
		if n <= 0 {
			n = 4
		}
		s.slots = make(chan struct{}, n)
	})
	wait := s.CheckWait
	if wait <= 0 {
		wait = 2 * time.Second
	}
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case s.slots <- struct{}{}:
		return func() { <-s.slots }, true
	case <-t.C:
	case <-ctx.Done():
	}
	return nil, false
}

// RegisterRoutes binds the device routes.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	if s.Now == nil {
		s.Now = time.Now
	}
	if s.Info == nil {
		s.Info = func(*core.RequestEvent) (string, string) { return "", "" }
	}
	r.Bind(revokedDeviceMiddleware())
	r.POST("/api/devices/grants", s.createGrant).Bind(apis.RequireAuth("users")).BindFunc(webdav.RefuseDeviceSession)
	r.POST("/api/devices/claim", s.claim)
	r.POST("/api/devices/session", s.session)
}

// readJSON reads a small JSON body into dst and puts the bytes back: PocketBase's session response reads the request
// again (fields, expand).
func readJSON(e *core.RequestEvent, dst any) error {
	raw, err := io.ReadAll(http.MaxBytesReader(e.Response, e.Request.Body, maxBody))
	e.Request.Body = io.NopCloser(bytes.NewReader(raw))
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, dst)
}

func badRequest(message string) error { return router.NewBadRequestError(message, nil) }

func tooMany() error {
	return router.NewTooManyRequestsError("Too many attempts. Please try again in a minute.", nil)
}

// codeHash is how a grant code is stored: its SHA-256, hex. The code has 256 random bits, so a fast hash is enough.
func codeHash(code string) string {
	sum := sha256.Sum256([]byte(code))
	return hex.EncodeToString(sum[:])
}

// newCode makes a grant code: 32 random bytes, URL-safe.
func newCode() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

// ChallengeOf is the PKCE S256 challenge of a verifier: base64url(SHA-256(verifier)), unpadded.
func ChallengeOf(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func isBase64URL(s string, min, max int, extra string) bool {
	if len(s) < min || len(s) > max {
		return false
	}
	for _, c := range s {
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '-', c == '_':
		case strings.ContainsRune(extra, c):
		default:
			return false
		}
	}
	return true
}

// validChallenge: a base64url SHA-256, 43 characters.
func validChallenge(c string) bool { return isBase64URL(c, 43, 43, "") }

// validVerifier: RFC 7636's code verifier alphabet, 43 to 128 characters.
func validVerifier(v string) bool { return isBase64URL(v, 43, 128, ".~") }

// validCode: what newCode makes.
func validCode(c string) bool { return isBase64URL(c, 43, 43, "") }

// publicBase is the address the phone should call: DRIFT_PUBLIC_URL, else the origin the browser used.
func (s *Service) publicBase(e *core.RequestEvent) string {
	if s.PublicURL != "" {
		return s.PublicURL
	}
	if u, err := url.Parse(e.Request.Header.Get("Origin")); err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" {
		return u.Scheme + "://" + u.Host
	}
	scheme := "http"
	if e.Request.TLS != nil || strings.EqualFold(e.Request.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + e.Request.Host
}
