// @file session.go
// @description POST /api/devices/session: a device secret becomes a PocketBase auth token and record, in the shape password sign-in gives; the token lasts SessionTTL and cannot be renewed.
// Used by: devices.go. Contract: docs/api/devices.md.
//
// Every refusal is one 401 with one message: an unknown id, a wrong secret, a revoked device, a WebDAV password, a
// disabled account and a removed account look the same, and cost the same bcrypt comparison. Managed mode (Yard) does
// not change this route: a device is linked by a signed-in person, so it does not answer "Sign in with Yard".
package devices

import (
	"errors"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/webdav"
)

// RemovedHeader with RemovedValue marks the 401 of the session call as Drift's own answer: the device is gone.
const (
	RemovedHeader = "X-Drift-Device"
	RemovedValue  = "removed"
)

func (s *Service) session(e *core.RequestEvent) error {
	if !s.Limits.SessionIP.Allow(e.RealIP()) {
		return tooMany()
	}
	var body struct {
		Device string `json:"device"`
	}
	if err := readJSON(e, &body); err != nil || body.Device == "" {
		return badRequest(`Send {"device": "<id>.<secret>"} as JSON.`)
	}
	id, _, _ := strings.Cut(body.Device, ".")
	if len(id) > 32 {
		id = id[:32]
	}
	if !s.Limits.SessionID.Allow("device:" + id) {
		return tooMany()
	}
	// Each check costs a bcrypt comparison whether or not the device exists, so only a few run at once: a flood of
	// calls with made-up secrets cannot take every core.
	release, ok := s.acquire(e.Request.Context())
	if !ok {
		e.Response.Header().Set("Retry-After", "5")
		return tooMany()
	}
	if s.CheckHook != nil {
		s.CheckHook()
	}
	cred, err := s.Passwords.VerifyDevice(body.Device)
	release()
	if errors.Is(err, webdav.ErrBadCredentials) {
		// A sign-in page in front of Drift (Yard's gate, a reverse proxy) answers 401 too, and a phone that took that for
		// "removed" would throw its link away. This header says the 401 is Drift's own.
		e.Response.Header().Set(RemovedHeader, RemovedValue)
		return router.NewUnauthorizedError("This device is not linked any more. Link it again from Drift's settings.", nil)
	}
	if err != nil {
		return e.InternalServerError("Failed to check the device", err)
	}
	user, err := e.App.FindRecordById("users", cred.UserID)
	if err != nil {
		return e.InternalServerError("Failed to read the account", err)
	}
	answer, err := authAnswer(e, user, cred.PasswordID)
	if err != nil {
		return e.InternalServerError("Failed to open the session", err)
	}
	return e.JSON(http.StatusOK, answer)
}
