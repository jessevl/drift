// @file sharing.go
// @description Public links and file requests: the service, link tokens and their hashes, the stored rows, and a link's status.
// Used by: internal/server (RegisterRoutes); the member endpoints are in shares_routes.go and requests_routes.go, the public ones in public.go and request_public.go.
//
// A token is 32 random bytes, base64url-encoded, shown once when the link is made. Only its SHA-256 is stored (`tokenHash`):
// the token has 256 bits of entropy, so a fast hash is enough and the lookup can use a unique index. Passwords are bcrypt.
// A link opens a folder's subtree (by `path` prefix) or one item; nothing outside it is reachable, whatever ids the caller sends.
// A form link (`formView` set) opens only a base's form: it describes the questions and adds rows, and never reads any.
package sharing

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
)

// Limiter is a rate limiter keyed by a string (server.RateLimiter).
type Limiter interface{ Allow(key string) bool }

// Limits are the rate limiters of the public endpoints; every field is required.
type Limits struct {
	// IP bounds every public call of one address.
	IP Limiter
	// Password bounds password guesses per link and address.
	Password Limiter
	// PasswordLink bounds password guesses per link, whoever asks.
	PasswordLink Limiter
	// Upload bounds file request uploads per address.
	Upload Limiter
	// UploadLink bounds file request uploads per request, whoever sends.
	UploadLink Limiter
	// Submit bounds public form submissions per address.
	Submit Limiter
	// SubmitLink bounds public form submissions per form link, whoever sends.
	SubmitLink Limiter
}

// Service holds what the endpoints read from.
type Service struct {
	Blobs  *blobs.Store
	Limits Limits
	// Now is the clock; tests replace it.
	Now func() time.Time
	// Quota fails when a workspace cannot store incoming more bytes (uploads.Service.CheckQuota); nil checks nothing.
	Quota func(workspace string, incoming int64) error
	// cookieKey signs password cookies. It is read from the key file given to New, so a restart keeps the cookies valid.
	cookieKey []byte
}

// New creates the service. keyFile holds the cookie key: it is created (mode 0600) on first use and never rotated, so
// a restart does not ask for link passwords again. An empty keyFile keeps a random key in memory (tests).
func New(store *blobs.Store, limits Limits, keyFile string) (*Service, error) {
	key, err := loadCookieKey(keyFile)
	if err != nil {
		return nil, err
	}
	return &Service{Blobs: store, Limits: limits, Now: time.Now, cookieKey: key}, nil
}

// loadCookieKey reads the 32-byte key stored hex-encoded in path, or makes and stores one.
func loadCookieKey(path string) ([]byte, error) {
	if path != "" {
		if key, ok := readCookieKey(path); ok {
			return key, nil
		}
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, fmt.Errorf("create the cookie key: %w", err)
	}
	if path == "" {
		return key, nil
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		// A concurrent start wrote it first, or a damaged file is in the way: use what is readable, otherwise fail.
		if existing, ok := readCookieKey(path); ok {
			return existing, nil
		}
		return nil, fmt.Errorf("store the cookie key %s: %w", path, err)
	}
	defer f.Close()
	if _, err := f.WriteString(hex.EncodeToString(key) + "\n"); err != nil {
		return nil, fmt.Errorf("store the cookie key %s: %w", path, err)
	}
	return key, nil
}

func readCookieKey(path string) ([]byte, bool) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, false
	}
	key, err := hex.DecodeString(strings.TrimSpace(string(raw)))
	return key, err == nil && len(key) == 32
}

// tokenPattern is the shape of a token: 32 bytes in unpadded base64url.
var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

// NewToken makes a token and the hash that is stored.
func NewToken() (token, hash string, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", fmt.Errorf("make a token: %w", err)
	}
	token = base64.RawURLEncoding.EncodeToString(raw)
	return token, HashToken(token), nil
}

// HashToken is the stored form of a token.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

const dbTimeLayout = "2006-01-02 15:04:05.000Z"

func dbTime(t time.Time) string { return t.UTC().Format(dbTimeLayout) }

// parseTime reads a stored date; an empty or bad value is the zero time ("never").
func parseTime(s string) time.Time {
	for _, layout := range []string{dbTimeLayout, "2006-01-02 15:04:05Z", time.RFC3339Nano} {
		if t, err := time.Parse(layout, s); err == nil {
			return t
		}
	}
	return time.Time{}
}

// Link statuses, as the Shared view shows them.
const (
	StatusActive    = "active"
	StatusExpired   = "expired"
	StatusRevoked   = "revoked"
	StatusExhausted = "exhausted"
)

// shareRow is a stored link to an item.
type shareRow struct {
	ID            string `db:"id"`
	Created       string `db:"created"`
	Workspace     string `db:"workspace"`
	Item          string `db:"item"`
	TokenHash     string `db:"tokenHash"`
	Expires       string `db:"expires"`
	PasswordHash  string `db:"passwordHash"`
	AllowDownload bool   `db:"allowDownload"`
	DownloadLimit int    `db:"downloadLimit"`
	DownloadCount int    `db:"downloadCount"`
	OpenCount     int    `db:"openCount"`
	CreatedBy     string `db:"createdBy"`
	Revoked       bool   `db:"revoked"`
	// FormView is the form view of a base a form link opens; '' for a link to an item.
	FormView string `db:"formView"`
}

const shareColumns = "id, created, workspace, item, tokenHash, expires, passwordHash, allowDownload, COALESCE(downloadLimit, 0) AS downloadLimit, COALESCE(downloadCount, 0) AS downloadCount, COALESCE(openCount, 0) AS openCount, createdBy, revoked, COALESCE(formView, '') AS formView"

// status says whether the link works. A link whose download limit is used up still shows its item; it just stops downloading.
func (s *shareRow) status(now time.Time) string {
	switch {
	case s.Revoked:
		return StatusRevoked
	case s.expired(now):
		return StatusExpired
	case s.DownloadLimit > 0 && s.DownloadCount >= s.DownloadLimit:
		return StatusExhausted
	}
	return StatusActive
}

func (s *shareRow) expired(now time.Time) bool {
	t := parseTime(s.Expires)
	return !t.IsZero() && !now.Before(t)
}

// findShare loads a link by token. It returns sql.ErrNoRows for a token of the wrong shape or one nobody made.
func findShare(db dbx.Builder, token string) (*shareRow, error) {
	if !tokenPattern.MatchString(token) {
		return nil, sql.ErrNoRows
	}
	var s shareRow
	err := db.NewQuery("SELECT " + shareColumns + " FROM shares WHERE tokenHash = {:h}").Bind(dbx.Params{"h": HashToken(token)}).One(&s)
	if err != nil {
		return nil, err
	}
	return &s, nil
}

func findShareByID(db dbx.Builder, id string) (*shareRow, error) {
	var s shareRow
	if err := db.NewQuery("SELECT " + shareColumns + " FROM shares WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&s); err != nil {
		return nil, err
	}
	return &s, nil
}

// requestRow is a stored file request.
type requestRow struct {
	ID            string `db:"id"`
	Created       string `db:"created"`
	Workspace     string `db:"workspace"`
	Folder        string `db:"folder"`
	TokenHash     string `db:"tokenHash"`
	Title         string `db:"title"`
	Message       string `db:"message"`
	Expires       string `db:"expires"`
	MaxFileSize   int64  `db:"maxFileSize"`
	RequireName   bool   `db:"requireName"`
	ReceivedCount int    `db:"receivedCount"`
	CreatedBy     string `db:"createdBy"`
	Revoked       bool   `db:"revoked"`
}

const requestColumns = "id, created, workspace, folder, tokenHash, title, message, expires, COALESCE(maxFileSize, 0) AS maxFileSize, requireName, COALESCE(receivedCount, 0) AS receivedCount, createdBy, revoked"

func (r *requestRow) status(now time.Time) string {
	if r.Revoked {
		return StatusRevoked
	}
	if t := parseTime(r.Expires); !t.IsZero() && !now.Before(t) {
		return StatusExpired
	}
	return StatusActive
}

func findRequest(db dbx.Builder, token string) (*requestRow, error) {
	if !tokenPattern.MatchString(token) {
		return nil, sql.ErrNoRows
	}
	var r requestRow
	err := db.NewQuery("SELECT " + requestColumns + " FROM file_requests WHERE tokenHash = {:h}").Bind(dbx.Params{"h": HashToken(token)}).One(&r)
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func findRequestByID(db dbx.Builder, id string) (*requestRow, error) {
	var r requestRow
	if err := db.NewQuery("SELECT " + requestColumns + " FROM file_requests WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&r); err != nil {
		return nil, err
	}
	return &r, nil
}

// itemRow is the part of an item the sharing code needs.
type itemRow struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Type      string `db:"type"`
	Name      string `db:"name"`
	Path      string `db:"path"`
	Index     string `db:"index"`
	Deleted   string `db:"deleted"`
	Hidden    bool   `db:"hidden"`
}

const itemColumns = "id, workspace, parent, type, name, path, `index`, deleted, hidden"

// findItem loads an item by id; sql.ErrNoRows when there is none.
func findItem(db dbx.Builder, id string) (*itemRow, error) {
	var it itemRow
	if err := db.NewQuery("SELECT " + itemColumns + " FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&it); err != nil {
		return nil, err
	}
	return &it, nil
}

func (it *itemRow) live() bool { return it.Deleted == "" && !it.Hidden }

// childPrefix is the `path` prefix every descendant of the item has.
func (it *itemRow) childPrefix() string { return it.Path + it.ID + "/" }

// covers reports whether other is the item itself or lies below it, in the same workspace. Both must be live.
func (it *itemRow) covers(other *itemRow) bool {
	if !it.live() || !other.live() || it.Workspace != other.Workspace {
		return false
	}
	return other.ID == it.ID || strings.HasPrefix(other.Path, it.childPrefix())
}

// errGone is the answer for a link that no longer works (revoked, expired, or its item is in the trash).
func errGone() error {
	return router.NewApiError(410, "This link is no longer available", nil)
}

func errNotFound() error {
	return router.NewNotFoundError("This link is not available", nil)
}

// isNoRows reports a missing row.
func isNoRows(err error) bool { return errors.Is(err, sql.ErrNoRows) }
