// @file grants.go
// @description POST /api/devices/grants (a signed-in person makes a one-time link code) and POST /api/devices/claim (the phone trades the code for a device secret, once).
// Used by: devices.go. Contract: docs/api/devices.md.
//
// The code is stored as its SHA-256 only. Claiming deletes the grant and creates the device in one transaction, and
// the delete is conditional on the row still being there and unexpired, so two claims racing for one code cannot both
// win. Every failure of the code or the verifier answers the same 400.
package devices

import (
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"

	"drift/internal/webdav"
)

const invalidCode = "This link code is not valid or has expired. Start again on the other device."

func (s *Service) createGrant(e *core.RequestEvent) error {
	if !s.Limits.GrantUser.Allow(e.Auth.Id) {
		return tooMany()
	}
	var body struct {
		Name      string `json:"name"`
		Challenge string `json:"challenge"`
	}
	if err := readJSON(e, &body); err != nil {
		return badRequest(`Send {"name"?, "challenge"?} as JSON.`)
	}
	name := strings.TrimSpace(body.Name)
	if len(name) > 100 {
		return badRequest("A device name is at most 100 characters.")
	}
	if body.Challenge != "" && !validChallenge(body.Challenge) {
		return badRequest("The challenge must be the base64url SHA-256 of your verifier (43 characters).")
	}
	code, err := newCode()
	if err != nil {
		return e.InternalServerError("Failed to make a link code", err)
	}
	now := s.Now().UTC()
	expires := now.Add(GrantTTL)
	var id string
	err = e.App.RunInTransaction(func(tx core.App) error {
		// Expired grants go, and the newest MaxOpenGrants-1 stay: with the new one that is the limit.
		if _, err := tx.DB().NewQuery("DELETE FROM device_grants WHERE user = {:u} AND expires <= {:now}").
			Bind(dbx.Params{"u": e.Auth.Id, "now": now.Format(dbTime)}).Execute(); err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery(`DELETE FROM device_grants WHERE user = {:u} AND id NOT IN
			(SELECT id FROM device_grants WHERE user = {:u} ORDER BY created DESC, rowid DESC LIMIT {:keep})`).
			Bind(dbx.Params{"u": e.Auth.Id, "keep": MaxOpenGrants - 1}).Execute(); err != nil {
			return err
		}
		col, err := tx.FindCachedCollectionByNameOrId("device_grants")
		if err != nil {
			return err
		}
		rec := core.NewRecord(col)
		rec.Set("user", e.Auth.Id)
		rec.Set("name", name)
		rec.Set("codeHash", codeHash(code))
		rec.Set("challenge", body.Challenge)
		rec.Set("expires", expires.Format(dbTime))
		if err := tx.Save(rec); err != nil {
			return err
		}
		id = rec.Id
		return nil
	})
	if err != nil {
		return e.InternalServerError("Failed to make a link code", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"id": id, "code": code, "expires": expires.Format("2006-01-02T15:04:05Z"), "server": s.publicBase(e),
	})
}

// grantRow is a stored grant.
type grantRow struct {
	ID        string `db:"id"`
	User      string `db:"user"`
	Name      string `db:"name"`
	Challenge string `db:"challenge"`
}

func (s *Service) claim(e *core.RequestEvent) error {
	if !s.Limits.ClaimIP.Allow(e.RealIP()) {
		return tooMany()
	}
	var body struct {
		Code     string `json:"code"`
		Verifier string `json:"verifier"`
		Name     string `json:"name"`
		Platform string `json:"platform"`
		Model    string `json:"model"`
	}
	if err := readJSON(e, &body); err != nil {
		return badRequest(`Send {"code", "verifier"?, "name", "platform"?, "model"?} as JSON.`)
	}
	// Checked before the code is looked at, so a bad name says nothing about the code.
	name, platform, model := strings.TrimSpace(body.Name), strings.TrimSpace(body.Platform), strings.TrimSpace(body.Model)
	if len(name) > 100 || len(platform) > 100 || len(model) > 100 {
		return badRequest("The name, platform and model are at most 100 characters each.")
	}
	if !validCode(body.Code) {
		return badRequest(invalidCode)
	}

	now := s.Now().UTC()
	var g grantRow
	err := e.App.DB().NewQuery(`SELECT g.id AS id, g.user AS user, g.name AS name, g.challenge AS challenge FROM device_grants g
		JOIN users u ON u.id = g.user WHERE g.codeHash = {:h} AND g.expires > {:now} AND u.disabled = 0`).
		Bind(dbx.Params{"h": codeHash(body.Code), "now": now.Format(dbTime)}).One(&g)
	if errors.Is(err, sql.ErrNoRows) {
		return badRequest(invalidCode)
	}
	if err != nil {
		return e.InternalServerError("Failed to read the link code", err)
	}
	if g.Challenge == "" && body.Verifier != "" {
		// A challenge-less grant (code or QR) is not for a browser hand-off: a claim that carries a verifier is a
		// phone waiting for its own hand-off, and must not take someone else's code.
		return badRequest(invalidCode)
	}
	if g.Challenge != "" {
		// A grant made for a browser hand-off needs the verifier its challenge came from; a wrong verifier does not
		// use the grant up (nobody can guess one, and the right phone may still claim it).
		if !validVerifier(body.Verifier) || subtle.ConstantTimeCompare([]byte(ChallengeOf(body.Verifier)), []byte(g.Challenge)) != 1 {
			return badRequest(invalidCode)
		}
	}
	if name == "" {
		name = strings.TrimSpace(g.Name)
	}
	if _, err := webdav.CheckName(name); err != nil {
		return badRequest("Give the device a name of 1 to 100 characters.")
	}

	secret, hash, err := webdav.NewSecret()
	if err != nil {
		return e.InternalServerError("Failed to make the device secret", err)
	}
	var deviceID string
	err = e.App.RunInTransaction(func(tx core.App) error {
		res, err := tx.DB().NewQuery("DELETE FROM device_grants WHERE id = {:id} AND expires > {:now}").
			Bind(dbx.Params{"id": g.ID, "now": now.Format(dbTime)}).Execute()
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return errGrantGone // another claim won, or it expired in between
		}
		deviceID, err = webdav.Insert(tx, g.User, webdav.NewPassword{Name: name, Kind: webdav.KindDevice, Platform: platform, Model: model, GrantID: g.ID}, hash)
		return err // a full list rolls the delete back: the grant stays claimable
	})
	var apiErr *router.ApiError
	switch {
	case errors.Is(err, errGrantGone):
		return badRequest(invalidCode)
	case errors.As(err, &apiErr):
		return apiErr
	case err != nil:
		return e.InternalServerError("Failed to link the device", err)
	}

	user, err := e.App.FindRecordById("users", g.User)
	if err != nil {
		return e.InternalServerError("Failed to read the account", err)
	}
	answer, err := authAnswer(e, user, deviceID)
	if err != nil {
		return err
	}
	srvName, srvVersion := s.Info(e)
	answer["device"] = deviceID + "." + secret
	answer["server"] = map[string]string{"name": srvName, "version": srvVersion}
	return e.JSON(http.StatusOK, answer)
}

var errGrantGone = fmt.Errorf("grant already used")

// authAnswer builds the answer of a device session: PocketBase's own session response (the one password sign-in
// returns, run into a buffer so its shape is exactly the sign-in's), with the token replaced by a static one of
// SessionTTL, which cannot be renewed.
func authAnswer(e *core.RequestEvent, user *core.Record, deviceID string) (map[string]any, error) {
	real := e.Response
	buf := &bufferedResponse{header: http.Header{}}
	e.Response = buf
	err := apis.RecordAuthResponse(e, user, "", nil)
	e.Response = real
	if err != nil {
		return nil, err
	}
	answer, err := buf.decode()
	if err != nil {
		return nil, err
	}
	// The same claims as PocketBase's static token, plus the device it was made for: every request with it is checked
	// against that device (revoked.go), so a revoked device loses its session at once, not when the token runs out.
	token, err := security.NewJWT(map[string]any{
		core.TokenClaimType:         core.TokenTypeAuth,
		core.TokenClaimId:           user.Id,
		core.TokenClaimCollectionId: user.Collection().Id,
		core.TokenClaimRefreshable:  false,
		DeviceClaim:                 deviceID,
	}, user.TokenKey()+user.Collection().AuthToken.Secret, SessionTTL)
	if err != nil {
		return nil, fmt.Errorf("make the device session token: %w", err)
	}
	answer["token"] = token
	return answer, nil
}
