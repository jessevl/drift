// @file zone.go
// @description The viewer's time zone for memories: `users.timezone` when set, else the `X-Drift-TZ` request header the frontend sends, else the server's zone. Also embeds the time-zone database so a minimal container can load zones.
// Used by: routes.go (which On this day card is today's), highlights and the cards ETag.
//
// Zone names are validated with time.LoadLocation, so a damaged header or column falls through to the next source.
package memories

import (
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	// The zone database (about 450 KB), so LoadLocation works where the OS has none.
	_ "time/tzdata"
)

// TZHeader is the request header that carries the browser's IANA zone name.
const TZHeader = "X-Drift-TZ"

// LoadZone returns the zone named, or false for an empty or unknown name ("Local" and "UTC" are not accepted from clients).
func LoadZone(name string) (*time.Location, bool) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 64 || name == "Local" {
		return nil, false
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, false
	}
	return loc, true
}

// ViewerLocation is the zone in which a viewer's "today" is read.
func ViewerLocation(user *core.Record, r *http.Request) *time.Location {
	if user != nil {
		if loc, ok := LoadZone(user.GetString("timezone")); ok {
			return loc
		}
	}
	if r != nil {
		if loc, ok := LoadZone(r.Header.Get(TZHeader)); ok {
			return loc
		}
	}
	return time.Local
}
