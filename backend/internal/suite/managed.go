// @file managed.go
// @description Managed mode in Drift: Frameer's Go kit `suite` (managed mode, the push key, Yard's id token, sign-in, the hooks and the Yard gate) bound to Drift's client id, name and DRIFT_YARD_URL and DRIFT_SUITE_SECRET.
// Used by: internal/server (routes, hooks), internal/setup, internal/suiterestore (PushRoute), internal/webdav through the users.disabled flag. Contract: docs/api/suite-accounts.md.
package suite

import (
	"log/slog"

	kitsuite "github.com/jessevl/frameer/go/suite"

	"drift/internal/config"
)

// ClientID is Drift's id in Yard: the `aud` of its tokens and the `client_id` of its sign-in.
const ClientID = "drift"

// Managed is the managed-mode state. A nil *Managed is a standalone Drift.
type Managed = kitsuite.Managed

// New returns the managed state, or nil for a standalone Drift. One variable alone, or a secret that is not 64 hex
// characters, is logged once (never the secret) and leaves Drift standalone.
func New(cfg config.Config, log *slog.Logger) *Managed {
	return kitsuite.New(kitsuite.Options{ClientID: ClientID, Name: "Drift", EnvPrefix: "DRIFT"}, cfg.YardURL, cfg.SuiteSecret, log)
}
