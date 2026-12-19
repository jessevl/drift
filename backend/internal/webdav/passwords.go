// @file passwords.go
// @description App passwords: the secrets WebDAV clients use for Basic auth, and the device secrets linked phones use (kind `device`). Creation, verification (bcrypt behind a small cache) and the /api/app-passwords endpoints.
// Used by: server.go (Basic auth), routes.go, internal/devices (linking and sessions).
//
// A password looks like "<record id>.<secret>". The id lets verification find the row with one primary key lookup, and
// the secret carries 160 bits of randomness, so a slow hash is only there as a second line of defence. Verifying with
// bcrypt on every request would still cost about 50 ms each, so a verified password is remembered (as a SHA-256 of the
// whole string, together with the stored hash it matched) until the row changes or the process restarts. Revoking
// deletes the row, which the next request notices because the row is read on every request.
//
// A device is the same row with kind `device`: WebDAV does not accept it (only `dav` passwords sign in there), and internal/devices
// exchanges it for an API session. A `dav` password is never accepted there.
package webdav

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base32"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
	"golang.org/x/crypto/bcrypt"
)

const (
	secretBytes = 20
	// maxPasswordsPerUser keeps the list readable and bounds what a stolen session can create.
	maxPasswordsPerUser = 50
	// lastUsedEvery limits how often a busy client writes the lastUsed column.
	lastUsedEvery = time.Minute
)

var secretEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

// The kinds of an app password. A row without a kind (made before migration 046) is a WebDAV password.
const (
	KindDAV    = "dav"
	KindDevice = "device"
)

// Credential is a verified app password.
type Credential struct {
	PasswordID string
	UserID     string
	Kind       string
}

// Passwords creates and verifies app passwords.
type Passwords struct {
	app core.App
	now func() time.Time

	mu       sync.Mutex
	verified map[string]verifiedEntry // by password id
	touched  map[string]time.Time     // by password id: when lastUsed was last written
}

type verifiedEntry struct {
	digest [sha256.Size]byte
	hash   string
}

// NewPasswords returns the password service of the app.
func NewPasswords(app core.App) *Passwords {
	return &Passwords{app: app, now: time.Now, verified: map[string]verifiedEntry{}, touched: map[string]time.Time{}}
}

// NewPassword describes an app password to create.
type NewPassword struct {
	Name     string
	Kind     string // KindDAV (default) or KindDevice
	Platform string // devices only, display text
	Model    string
	GrantID  string // the link grant a device was claimed from
}

// Create stores a new WebDAV app password for the user and returns its id and the secret to show once.
func (p *Passwords) Create(userID, name string) (id, password string, err error) {
	secret, hash, err := NewSecret()
	if err != nil {
		return "", "", err
	}
	id, err = Insert(p.app, userID, NewPassword{Name: name, Kind: KindDAV}, hash)
	if err != nil {
		return "", "", err
	}
	return id, id + "." + secret, nil
}

// NewSecret makes the random part of an app password and its bcrypt hash. It is separate from Insert so a caller in a
// transaction does not hold the write lock for the 50 ms the hash takes.
func NewSecret() (secret, hash string, err error) {
	raw := make([]byte, secretBytes)
	if _, err := rand.Read(raw); err != nil {
		return "", "", fmt.Errorf("generate app password: %w", err)
	}
	secret = strings.ToLower(secretEncoding.EncodeToString(raw))
	h, err := bcrypt.GenerateFromPassword([]byte(secret), bcrypt.DefaultCost)
	if err != nil {
		return "", "", fmt.Errorf("hash app password: %w", err)
	}
	return secret, string(h), nil
}

// CheckName trims a name and refuses an empty or over-long one.
func CheckName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 100 {
		return "", router.NewBadRequestError("Give the app password a name of 1 to 100 characters", nil)
	}
	return name, nil
}

// Insert stores the row of an app password whose hash NewSecret made, and returns its id. Run it on the transaction
// app to make it part of a larger step (a device claim consumes its grant in the same transaction).
func Insert(app core.App, userID string, in NewPassword, hash string) (string, error) {
	name, err := CheckName(in.Name)
	if err != nil {
		return "", err
	}
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM app_passwords WHERE user = {:u}").Bind(dbx.Params{"u": userID}).Row(&n); err != nil {
		return "", err
	}
	if n >= maxPasswordsPerUser {
		return "", router.NewBadRequestError(fmt.Sprintf("At most %d app passwords and devices; remove one you no longer use", maxPasswordsPerUser), nil)
	}
	col, err := app.FindCachedCollectionByNameOrId("app_passwords")
	if err != nil {
		return "", err
	}
	kind := in.Kind
	if kind == "" {
		kind = KindDAV
	}
	rec := core.NewRecord(col)
	rec.Set("user", userID)
	rec.Set("name", name)
	rec.Set("hash", hash)
	rec.Set("kind", kind)
	rec.Set("platform", in.Platform)
	rec.Set("model", in.Model)
	rec.Set("grantId", in.GrantID)
	if err := app.Save(rec); err != nil {
		return "", fmt.Errorf("save app password: %w", err)
	}
	return rec.Id, nil
}

// ErrBadCredentials is returned for every kind of failure, so a client cannot tell a wrong user from a wrong secret.
var ErrBadCredentials = errors.New("invalid credentials")

// Verify checks the Basic auth pair. The user name must be the account's email address (or its id). Only a `dav`
// password passes: a device secret opens API sessions and nothing else, so a phone's secret cannot read the drive.
func (p *Passwords) Verify(username, password string) (*Credential, error) {
	return p.check(password, KindDAV, username, false)
}

// VerifyDevice checks a device secret ("<id>.<secret>") for a session. Only kind `device` passes; a WebDAV password,
// an unknown id, a wrong secret, a revoked device and a disabled or removed account all fail the same way and cost
// the same bcrypt comparison, so the answer and its timing say nothing about which it was.
func (p *Passwords) VerifyDevice(device string) (*Credential, error) {
	return p.check(device, KindDevice, "", true)
}

var (
	dummyOnce sync.Once
	dummyHash []byte
)

// burn spends one bcrypt comparison where there is no row to compare with.
func burn(secret string) {
	dummyOnce.Do(func() { dummyHash, _ = bcrypt.GenerateFromPassword([]byte("no such device"), bcrypt.DefaultCost) })
	_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(secret))
}

// check finds the row of "<id>.<secret>" and compares the secret. kind "" accepts either kind; anyUser skips the
// user name match (a device presents no user name).
func (p *Passwords) check(password, kind, username string, anyUser bool) (*Credential, error) {
	id, secret, ok := strings.Cut(password, ".")
	if !ok || id == "" || secret == "" || len(id) > 32 || len(secret) > 128 {
		burn(secret)
		return nil, ErrBadCredentials
	}
	var row struct {
		User  string `db:"user"`
		Hash  string `db:"hash"`
		Email string `db:"email"`
		Kind  string `db:"kind"`
	}
	err := p.app.DB().NewQuery(`SELECT p.user AS user, p.hash AS hash, u.email AS email, COALESCE(NULLIF(p.kind, ''), 'dav') AS kind
		FROM app_passwords p JOIN users u ON u.id = p.user WHERE p.id = {:id} AND u.disabled = 0`).Bind(dbx.Params{"id": id}).One(&row)
	if errors.Is(err, sql.ErrNoRows) {
		burn(secret)
		return nil, ErrBadCredentials
	}
	if err != nil {
		return nil, fmt.Errorf("read app password: %w", err)
	}
	if (kind != "" && row.Kind != kind) ||
		(!anyUser && !strings.EqualFold(strings.TrimSpace(username), row.Email) && username != row.User) {
		burn(secret)
		return nil, ErrBadCredentials
	}

	digest := sha256.Sum256([]byte(password))
	p.mu.Lock()
	cached, hit := p.verified[id]
	p.mu.Unlock()
	if !hit || cached.hash != row.Hash || subtle.ConstantTimeCompare(cached.digest[:], digest[:]) != 1 {
		if bcrypt.CompareHashAndPassword([]byte(row.Hash), []byte(secret)) != nil {
			return nil, ErrBadCredentials
		}
		p.mu.Lock()
		p.verified[id] = verifiedEntry{digest: digest, hash: row.Hash}
		p.mu.Unlock()
	}
	p.touch(id)
	return &Credential{PasswordID: id, UserID: row.User, Kind: row.Kind}, nil
}

// touch records the use of a password, at most once a minute.
func (p *Passwords) touch(id string) {
	now := p.now()
	p.mu.Lock()
	last, seen := p.touched[id]
	if seen && now.Sub(last) < lastUsedEvery {
		p.mu.Unlock()
		return
	}
	p.touched[id] = now
	p.mu.Unlock()
	_, err := p.app.DB().NewQuery("UPDATE app_passwords SET lastUsed = {:t} WHERE id = {:id}").
		Bind(dbx.Params{"t": now.UTC().Format("2006-01-02 15:04:05.000Z"), "id": id}).Execute()
	if err != nil {
		p.app.Logger().Warn("webdav: update lastUsed", "error", err)
	}
}

// forget drops what is remembered about a revoked password.
func (p *Passwords) forget(id string) {
	p.mu.Lock()
	delete(p.verified, id)
	delete(p.touched, id)
	p.mu.Unlock()
}

// listed is one app password as the settings page shows it. The hash never leaves the server.
type listed struct {
	ID       string `db:"id" json:"id"`
	Name     string `db:"name" json:"name"`
	Kind     string `db:"kind" json:"kind"`
	Platform string `db:"platform" json:"platform"`
	Model    string `db:"model" json:"model"`
	GrantID  string `db:"grantId" json:"grantId"`
	Created  string `db:"created" json:"created"`
	LastUsed string `db:"lastUsed" json:"lastUsed"`
}

// RegisterPasswordRoutes binds GET and POST /api/app-passwords, and PATCH and DELETE /api/app-passwords/{id}. A
// device session may read the list and nothing else.
func RegisterPasswordRoutes(r *router.Router[*core.RequestEvent], p *Passwords) {
	auth := apis.RequireAuth("users")
	r.GET("/api/app-passwords", p.list).Bind(auth)
	r.POST("/api/app-passwords", p.create).Bind(auth).BindFunc(RefuseDeviceSession)
	r.PATCH("/api/app-passwords/{id}", p.rename).Bind(auth).BindFunc(RefuseDeviceSession)
	r.DELETE("/api/app-passwords/{id}", p.revoke).Bind(auth).BindFunc(RefuseDeviceSession)
}

// RefuseDeviceSession is a middleware for the routes that make, rename or remove credentials (app passwords, devices,
// link codes): it lets only a session a person opened themselves through. A device session carries a static token
// (internal/devices), which is the one kind without the `refreshable` claim, so a phone that was stolen or removed
// cannot use the token it still holds to link another device or to make an app password that outlives it. The token
// was verified by the auth middleware before this runs; a request without a readable token is refused too.
func RefuseDeviceSession(e *core.RequestEvent) error {
	token := e.Request.Header.Get("Authorization")
	if len(token) > 7 && strings.EqualFold(token[:7], "Bearer ") { // as PocketBase reads it
		token = token[7:]
	}
	claims, _ := security.ParseUnverifiedJWT(token)
	if renewable, _ := claims[core.TokenClaimRefreshable].(bool); !renewable {
		return e.ForbiddenError("A linked device cannot manage devices and app passwords. Open Drift in a browser for that.", nil)
	}
	return e.Next()
}

func (p *Passwords) list(e *core.RequestEvent) error {
	rows := []listed{}
	err := e.App.DB().NewQuery(`SELECT id, name, COALESCE(NULLIF(kind, ''), 'dav') AS kind, COALESCE(platform, '') AS platform, COALESCE(model, '') AS model,
		COALESCE(grantId, '') AS grantId, created, COALESCE(lastUsed, '') AS lastUsed FROM app_passwords
		WHERE user = {:u} ORDER BY created DESC, id`).Bind(dbx.Params{"u": e.Auth.Id}).All(&rows)
	if err != nil {
		return e.InternalServerError("Failed to list app passwords", err)
	}
	return e.JSON(http.StatusOK, rows)
}

func (p *Passwords) create(e *core.RequestEvent) error {
	var body struct {
		Name string `json:"name"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	id, password, err := p.Create(e.Auth.Id, body.Name)
	if err != nil {
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) {
			return apiErr
		}
		return e.InternalServerError("Failed to create the app password", err)
	}
	// The secret is returned this once; only its hash is stored.
	return e.JSON(http.StatusOK, map[string]string{"id": id, "name": strings.TrimSpace(body.Name), "password": password, "username": e.Auth.Email()})
}

func (p *Passwords) revoke(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	res, err := e.App.DB().NewQuery("DELETE FROM app_passwords WHERE id = {:id} AND user = {:u}").Bind(dbx.Params{"id": id, "u": e.Auth.Id}).Execute()
	if err != nil {
		return e.InternalServerError("Failed to revoke the app password", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return e.NotFoundError("App password not found", nil)
	}
	p.forget(id)
	return e.NoContent(http.StatusNoContent)
}

func (p *Passwords) rename(e *core.RequestEvent) error {
	var body struct {
		Name string `json:"name"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	name, err := CheckName(body.Name)
	if err != nil {
		return err
	}
	res, err := e.App.DB().NewQuery("UPDATE app_passwords SET name = {:n} WHERE id = {:id} AND user = {:u}").Bind(dbx.Params{"n": name, "id": e.Request.PathValue("id"), "u": e.Auth.Id}).Execute()
	if err != nil {
		return e.InternalServerError("Failed to rename the app password", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return e.NotFoundError("App password not found", nil)
	}
	return e.NoContent(http.StatusNoContent)
}
