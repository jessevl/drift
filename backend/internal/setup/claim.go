// @file claim.go
// @description The setup claim of the Yard suite contract: POST /api/setup/claim makes the first user and their personal workspace without a usable password and answers with a one-hour, single-use link; GET/POST /api/claim/{token} let the person open it and choose a password.
// Used by: internal/server (routes, registration hook, /api/config).
//
// The contract is Yard's docs/api/suite.md. Without DRIFT_SETUP_TOKEN nothing here exists: the claim answers 404 and
// registration is as DRIFT_REGISTRATION_CLOSED says. With it, registration is closed until the claim is spent. The
// claim stays open until its user has set a password through the link (usedAt in setup_claims is the only state): while
// open, a repeated call with the same household and admin answers with a fresh link and deletes the earlier ones, a
// different body is 409, and once spent every call is 409. The token is compared
// in constant time and after five wrong tries everything answers 429 for a minute. The link is 32 random bytes held
// only as their SHA-256; neither the token nor the link is ever logged (server/logmask.go masks the link's path).
package setup

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	kitclaim "github.com/jessevl/frameer/go/claim"

	"drift/internal/config"
)

// TokenHeader carries the setup token.
const TokenHeader = kitclaim.TokenHeader

// Lifetime is how long the claim link works.
const Lifetime = kitclaim.Lifetime

const (
	minPassLen = 8
	// maxPassBytes is the most PocketBase's password field takes; a longer one would pass here and fail on save.
	maxPassBytes = 71
)

// open reports whether a claim was made and none of its links has been used.
func open(app core.App) bool {
	var one int
	return app.DB().NewQuery(`SELECT 1 FROM setup_claims LIMIT 1`).Row(&one) == nil && !usedLink(app)
}

func usedLink(app core.App) bool {
	var one int
	return app.DB().NewQuery(`SELECT 1 FROM setup_claims WHERE usedAt != 0 LIMIT 1`).Row(&one) == nil
}

// Spent reports whether the claim is over: its user has set a password through a link, or somebody signed up another
// way before any claim was made. A claim made but not accepted yet is open, so registration stays closed.
func Spent(app core.App) bool {
	var one int
	err := app.DB().NewQuery(`SELECT 1 FROM setup_claims WHERE usedAt != 0 LIMIT 1`).Row(&one)
	if err == nil {
		return true
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return true // unknown is treated as spent: the safe side for the claim, and registration stays as configured
	}
	if open(app) {
		return false
	}
	err = app.DB().NewQuery(`SELECT 1 FROM users LIMIT 1`).Row(&one)
	return !errors.Is(err, sql.ErrNoRows)
}

// RegistrationClosed reports whether self-service signups are refused: by DRIFT_REGISTRATION_CLOSED, or because Yard
// set a setup token and the claim is not spent yet.
func RegistrationClosed(app core.App, cfg config.Config) bool {
	return cfg.RegistrationClosed || cfg.Managed() || !HasOwner(app) || (cfg.SetupToken != "" && !Spent(app))
}

// HasOwner reports whether the server has its owner. Until it does, no sign-up request is served whatever
// DRIFT_REGISTRATION_CLOSED says: only the claim (or DRIFT_ADMIN_EMAIL and DRIFT_ADMIN_PASSWORD) creates the owner.
func HasOwner(app core.App) bool {
	var one int
	return app.DB().NewQuery(`SELECT 1 FROM users WHERE owner = 1 LIMIT 1`).Row(&one) == nil
}

func fieldError(field, msg string) error {
	return router.NewBadRequestError(msg, map[string]any{field: msg})
}

// validate checks the body against the contract's rules and returns the cleaned public URL.
func validate(in *kitclaim.Input) (string, error) {
	in.Household.Name = strings.TrimSpace(in.Household.Name)
	in.Admin.Name = strings.TrimSpace(in.Admin.Name)
	in.Admin.Email = strings.TrimSpace(in.Admin.Email)
	if n := utf8.RuneCountInString(in.Household.Name); n < 1 || n > 80 {
		return "", fieldError("household.name", "1 to 80 characters.")
	}
	if _, err := time.LoadLocation(in.Household.TimeZone); err != nil || in.Household.TimeZone == "" || in.Household.TimeZone == "Local" {
		return "", fieldError("household.timeZone", "An IANA time zone such as Europe/Amsterdam.")
	}
	if n := utf8.RuneCountInString(in.Admin.Name); n < 1 || n > 80 {
		return "", fieldError("admin.name", "1 to 80 characters.")
	}
	if !validEmail(in.Admin.Email) {
		return "", fieldError("admin.email", "A valid e-mail address of at most 254 characters.")
	}
	base := strings.TrimRight(strings.TrimSpace(in.PublicURL), "/")
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil || len(base) > 300 {
		return "", fieldError("publicUrl", "An http or https address.")
	}
	return base, nil
}

func validEmail(s string) bool {
	at := strings.LastIndex(s, "@")
	return len(s) <= 254 && at > 0 && at < len(s)-1 && !strings.ContainsAny(s, " \t\r\n<>,;") && strings.Contains(s[at:], ".") && !strings.HasSuffix(s, ".")
}

func randomSecret(n int) (string, error) { return kitclaim.RandomSecret(n) }

// hashToken is how a link's secret is stored.
func hashToken(secret string) string { return kitclaim.HashSecret(secret) }

func errSpent() error {
	return router.NewApiError(http.StatusConflict, "Drift is already set up.", nil)
}

// RegisterRoutes binds the claim routes. Without a token POST /api/setup/claim answers 404, as if it did not exist.
func RegisterRoutes(r *router.Router[*core.RequestEvent], cfg config.Config) {
	r.POST("/api/setup/claim", claimFlow(cfg.SetupToken).Claim)
	r.GET("/api/claim/{token}", show(cfg))
	r.POST("/api/claim/{token}/accept", accept(cfg))
}

// claimFlow is POST /api/setup/claim. The answers follow the contract: 404 without a token, 429, 401, 409, 503, 400, 200.
func claimFlow(token string) *kitclaim.Flow {
	return &kitclaim.Flow{
		Guard:      kitclaim.NewGuard(token, kitclaim.GuardOptions{WrongText: kitclaim.WrongTokenText}),
		Ready:      ready,
		Spent:      func(app core.App) (bool, error) { return Spent(app), nil },
		SpentError: errSpent,
		Read: func(e *core.RequestEvent) (kitclaim.Input, string, error) {
			var in kitclaim.Input
			e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, kitclaim.MaxBody)
			if err := json.NewDecoder(e.Request.Body).Decode(&in); err != nil {
				return in, "", router.NewBadRequestError("Send {household, admin, publicUrl} as JSON of at most 4 KiB.", nil)
			}
			base, err := validate(&in)
			return in, base, err
		},
		PasswordBytes: 24,
		Open: func(tx core.App, in kitclaim.Input, password, secret string, _, expires time.Time) error {
			if open(tx) {
				return refresh(tx, in, secret, expires)
			}
			return create(tx, in, password, secret, expires)
		},
	}
}

// ready answers 503 until the users and workspaces collections exist.
func ready(app core.App) error {
	for _, name := range []string{"users", "workspaces"} {
		if _, err := app.FindCollectionByNameOrId(name); err != nil {
			return router.NewApiError(http.StatusServiceUnavailable, "Drift is not ready yet.", nil)
		}
	}
	return nil
}

// create makes the user (the hook adds the personal workspace), names that workspace after the household and records
// the spent claim with the hash of the link.
func create(tx core.App, in kitclaim.Input, password, secret string, expires time.Time) error {
	col, err := tx.FindCollectionByNameOrId("users")
	if err != nil {
		return fmt.Errorf("find users collection: %w", err)
	}
	user := core.NewRecord(col)
	user.SetEmail(in.Admin.Email)
	user.SetPassword(password)
	user.SetVerified(true)
	user.Set("name", in.Admin.Name)
	user.Set("timezone", in.Household.TimeZone)
	if err := tx.Save(user); err != nil {
		var verrs validation.Errors
		if errors.As(err, &verrs) {
			return fieldError("admin.email", "That e-mail address cannot be used.")
		}
		return fmt.Errorf("create first user: %w", err)
	}
	if err := createHousehold(tx, user.Id, in.Household.Name); err != nil {
		return err
	}
	return saveLink(tx, user.Id, secret, expires)
}

// createHousehold makes the shared household workspace the owner owns; the owner keeps "Personal".
func createHousehold(tx core.App, ownerID, name string) error {
	wsCol, err := tx.FindCollectionByNameOrId("workspaces")
	if err != nil {
		return fmt.Errorf("find workspaces collection: %w", err)
	}
	household := core.NewRecord(wsCol)
	household.Set("name", name)
	household.Set("owner", ownerID)
	household.Set("isHousehold", true)
	household.Set("storageUsed", 0)
	if err := tx.Save(household); err != nil {
		return fmt.Errorf("create the household workspace: %w", err)
	}
	return nil
}

func saveLink(tx core.App, userID, secret string, expires time.Time) error {
	if _, err := tx.DB().NewQuery(`INSERT INTO setup_claims (tokenHash, userId, expiresAt) VALUES ({:h}, {:u}, {:e})`).
		Bind(dbx.Params{"h": hashToken(secret), "u": userID, "e": expires.Unix()}).Execute(); err != nil {
		return fmt.Errorf("save claim link: %w", err)
	}
	return nil
}

// refresh checks a repeated body against the first one, removes every earlier link of the open claim and records the
// fresh one.
func refresh(tx core.App, in kitclaim.Input, secret string, expires time.Time) error {
	var userID string
	if err := tx.DB().NewQuery(`SELECT userId FROM setup_claims LIMIT 1`).Row(&userID); err != nil {
		return fmt.Errorf("find claim user: %w", err)
	}
	user, err := tx.FindRecordById("users", userID)
	if err != nil {
		return fmt.Errorf("find claim user %s: %w", userID, err)
	}
	var wsName string
	// A claim opened before the household workspace existed named the personal workspace instead.
	if err := tx.DB().NewQuery(`SELECT name FROM workspaces WHERE owner = {:o} ORDER BY isHousehold DESC, created LIMIT 1`).Bind(dbx.Params{"o": userID}).Row(&wsName); err != nil {
		return fmt.Errorf("find claim workspace: %w", err)
	}
	if in.Household.Name != wsName || in.Household.TimeZone != user.GetString("timezone") ||
		in.Admin.Name != user.GetString("name") || !strings.EqualFold(in.Admin.Email, user.Email()) {
		return router.NewApiError(http.StatusConflict, "Drift is already being claimed with other details.", nil)
	}
	if _, err := tx.DB().NewQuery(`DELETE FROM setup_claims WHERE userId = {:u}`).Bind(dbx.Params{"u": userID}).Execute(); err != nil {
		return fmt.Errorf("remove old claim links: %w", err)
	}
	return saveLink(tx, userID, secret, expires)
}

// openClaim returns the user of an open link: known, unused and not expired. Anything else is the same 404. A nil user
// with a nil error is a standalone link (see standalone.go): the person who opens it creates the owner.
func openClaim(app core.App, token string) (*core.Record, error) {
	gone := router.NewNotFoundError("This link is not valid any more.", nil)
	var row struct {
		UserID    string `db:"userId"`
		ExpiresAt int64  `db:"expiresAt"`
		UsedAt    int64  `db:"usedAt"`
	}
	err := app.DB().NewQuery(`SELECT userId, expiresAt, usedAt FROM setup_claims WHERE tokenHash = {:h}`).Bind(dbx.Params{"h": hashToken(token)}).One(&row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, gone
		}
		return nil, fmt.Errorf("find claim link: %w", err)
	}
	if row.UsedAt != 0 || time.Now().Unix() >= row.ExpiresAt {
		return nil, gone
	}
	if row.UserID == standaloneUser {
		// The standalone link creates the owner, so it dies as soon as somebody else became one.
		if HasOwner(app) {
			return nil, gone
		}
		return nil, nil
	}
	user, err := app.FindRecordById("users", row.UserID)
	if err != nil {
		return nil, gone
	}
	return user, nil
}

func asAPIError(e *core.RequestEvent, err error) error {
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) {
		return apiErr
	}
	return e.InternalServerError("", err)
}

// show is GET /api/claim/{token}. Under Yard (cfg.Managed()) a Yard link answers "managed": true: nobody signs in with a
// password there, so the page asks for none.
func show(cfg config.Config) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error { return showClaim(e, cfg.Managed()) }
}

func showClaim(e *core.RequestEvent, managed bool) error {
	user, err := openClaim(e.App, e.Request.PathValue("token"))
	if err != nil {
		return asAPIError(e, err)
	}
	if user == nil {
		return e.JSON(http.StatusOK, map[string]any{
			"person":      map[string]string{"name": "", "email": ""},
			"household":   map[string]string{"name": "", "timeZone": ""},
			"createOwner": true,
		})
	}
	var household string
	_ = e.App.DB().NewQuery(`SELECT name FROM workspaces WHERE owner = {:o} AND isHousehold = 1 LIMIT 1`).Bind(dbx.Params{"o": user.Id}).Row(&household)
	return e.JSON(http.StatusOK, map[string]any{
		"person":    map[string]string{"name": user.GetString("name"), "email": user.Email()},
		"household": map[string]string{"name": household, "timeZone": user.GetString("timezone")},
		"managed":   managed,
	})
}

// accept is POST /api/claim/{token}/accept. Under Yard a Yard link sets no password: one sent in the body is ignored and
// the owner keeps the random, unusable one from the claim. Everywhere else the password is required.
func accept(cfg config.Config) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error { return acceptClaim(e, cfg.Managed()) }
}

func acceptClaim(e *core.RequestEvent, managed bool) error {
	var body struct {
		Password string `json:"password"`
		// Email and Name only count on a standalone link, where the owner does not exist yet.
		Email string `json:"email"`
		Name  string `json:"name"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body.", err)
	}
	token := e.Request.PathValue("token")
	var userID string
	err := e.App.RunInTransaction(func(tx core.App) error {
		user, err := openClaim(tx, token)
		if err != nil {
			return err
		}
		if (user == nil || !managed) && (utf8.RuneCountInString(body.Password) < minPassLen || len(body.Password) > maxPassBytes) {
			return fieldError("password", fmt.Sprintf("%d characters to %d bytes.", minPassLen, maxPassBytes))
		}
		if user == nil {
			// Standalone: the owner gets Personal only. The shared household workspace is Yard's
			// (the Yard claim names it after the household).
			if user, err = createStandaloneOwner(tx, body.Email, body.Name, body.Password); err != nil {
				return err
			}
		} else if !managed {
			user.SetPassword(body.Password)
			if err := tx.Save(user); err != nil {
				return fmt.Errorf("save password: %w", err)
			}
		}
		// usedAt = 0 in the WHERE makes a second use fail even if two requests race.
		err = kitclaim.Spend(tx, `UPDATE setup_claims SET usedAt = {:t} WHERE tokenHash = {:h} AND usedAt = 0`,
			dbx.Params{"t": time.Now().Unix(), "h": hashToken(token)})
		if errors.Is(err, kitclaim.ErrDead) {
			return err
		}
		if err != nil {
			return fmt.Errorf("mark claim used: %w", err)
		}
		userID = user.Id
		return nil
	})
	if err != nil {
		return asAPIError(e, err)
	}
	user, err := e.App.FindRecordById("users", userID)
	if err != nil {
		return e.InternalServerError("", err)
	}
	return apis.RecordAuthResponse(e, user, "password", nil)
}
