// @file revoked.go
// @description A device session token names its device (the `deviceId` claim); every request with one is checked against the device's row, so a revoked device is signed out at once instead of when its token (SessionTTL) runs out.
// Used by: devices.go (RegisterRoutes), grants.go (authAnswer).
package devices

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
	"strings"
)

// DeviceClaim is the claim of a device session token that holds the device's id.
const DeviceClaim = "deviceId"

// revokedDeviceMiddleware runs right after PocketBase has loaded and verified the token. A device token whose device
// row is gone (revoked) or belongs to another account answers 401 with the "removed" mark the phone reads. The check
// is one lookup by primary key; it is not cached, so a revoke takes effect on the next request.
func revokedDeviceMiddleware() *hook.Handler[*core.RequestEvent] {
	return &hook.Handler[*core.RequestEvent]{
		Id:       "driftRevokedDevice",
		Priority: apis.DefaultLoadAuthTokenMiddlewarePriority + 2,
		Func: func(e *core.RequestEvent) error {
			if e.Auth == nil {
				return e.Next()
			}
			token := e.Request.Header.Get("Authorization")
			if len(token) > 7 && strings.EqualFold(token[:7], "Bearer ") {
				token = token[7:]
			}
			claims, _ := security.ParseUnverifiedJWT(token) // verified by the auth loader already
			id, _ := claims[DeviceClaim].(string)
			if id == "" {
				return e.Next()
			}
			var n int
			err := e.App.DB().NewQuery("SELECT COUNT(*) FROM app_passwords WHERE id = {:id} AND user = {:u} AND kind = 'device'").
				Bind(dbx.Params{"id": id, "u": e.Auth.Id}).Row(&n)
			if err != nil {
				return e.InternalServerError("Failed to check the device", err)
			}
			if n == 0 {
				e.Response.Header().Set(RemovedHeader, RemovedValue)
				return router.NewUnauthorizedError("This device is not linked any more. Link it again from Drift's settings.", nil)
			}
			return e.Next()
		},
	}
}
