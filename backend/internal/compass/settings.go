// @file settings.go
// @description Where Drift finds Compass and which AI features are on. DRIFT_COMPASS_URL and DRIFT_COMPASS_TOKEN (Yard fills them) win and are shown locked; without them the server owner enters an address and a token in Settings › Compass, stored in `_params`. Each feature has a server-wide switch, on by default.
// Used by: service.go (Reload), routes.go (Settings › Compass).
package compass

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const settingsParam = "drift_compass"

// Stored is what Settings › Compass keeps.
type Stored struct {
	URL   string `json:"url"`
	Token string `json:"token"`
	// Off lists the features the server owner turned off.
	Off []string `json:"off,omitempty"`
}

func loadStored(app core.App) Stored {
	var v string
	_ = app.DB().NewQuery("SELECT COALESCE(value, '') FROM _params WHERE id = {:id}").Bind(dbx.Params{"id": settingsParam}).Row(&v)
	var s Stored
	_ = json.Unmarshal([]byte(v), &s)
	return s
}

func saveStored(app core.App, s Stored) error {
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	_, err = app.DB().NewQuery("INSERT INTO _params (id, value, created, updated) VALUES ({:id}, {:v}, datetime('now'), datetime('now')) ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated = excluded.updated").
		Bind(dbx.Params{"id": settingsParam, "v": string(b)}).Execute()
	if err != nil {
		return fmt.Errorf("store the Compass settings: %w", err)
	}
	return nil
}

// validURL checks an address typed in Settings.
func validURL(raw string) (string, error) {
	raw = strings.TrimRight(strings.TrimSpace(raw), "/")
	if raw == "" {
		return "", nil
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.RawQuery != "" {
		return "", errors.New("the address must be an http or https URL")
	}
	return raw, nil
}

// isOff reports whether the owner turned a feature off. Rewrite took over from Tidy: a Tidy switched off keeps it off.
func (s Stored) isOff(feature string) bool {
	return slices.Contains(s.Off, feature) || (feature == FeatureRewrite && slices.Contains(s.Off, "tidy"))
}
