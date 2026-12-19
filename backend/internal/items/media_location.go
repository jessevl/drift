// @file media_location.go
// @description PATCH /api/media/location: sets the position of photos and videos by hand (a place from the picker or a pin on the map). Writes lat and lon and marks meta.geoSource = "manual", then names the place from the geocoder. The file itself is never touched, and a later metadata read keeps the chosen position.
// Used by: browse_routes.go. Contract in docs/api/items.md.
package items

import (
	"drift/internal/mediawords"
	"encoding/json"
	"math"
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/places"
	"drift/internal/smart"
	"drift/internal/workspaces"
)

// maxLocationItems bounds one request.
const maxLocationItems = 1000

// GeoSourceManual is meta.geoSource of a position the user chose.
const GeoSourceManual = "manual"

type locationBody struct {
	Workspace string   `json:"workspace"`
	IDs       []string `json:"ids"`
	Lat       *float64 `json:"lat"`
	Lon       *float64 `json:"lon"`
}

func validCoordinate(lat, lon float64) bool {
	if math.IsNaN(lat) || math.IsNaN(lon) || math.Abs(lat) > 90 || math.Abs(lon) > 180 {
		return false
	}
	return lat != 0 || lon != 0 // (0, 0) is "no position" in the table
}

func setMediaLocation(e *core.RequestEvent) error {
	var in locationBody
	if err := e.BindBody(&in); err != nil {
		return errInvalid("Invalid request body")
	}
	if _, err := workspaces.RequireMember(e, in.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if len(in.IDs) == 0 || len(in.IDs) > maxLocationItems {
		return errInvalid("ids must hold 1 to %d photos", maxLocationItems)
	}
	if in.Lat == nil || in.Lon == nil || !validCoordinate(*in.Lat, *in.Lon) {
		return errInvalid("lat and lon must be a position on the globe")
	}
	ref, named := places.Locate(*in.Lat, *in.Lon)
	changed := 0
	err := e.App.RunInTransaction(func(tx core.App) error {
		for _, id := range in.IDs {
			rec, err := tx.FindRecordById("items", id)
			if err != nil || rec.GetString("workspace") != in.Workspace || rec.GetString("type") != "file" || rec.GetString("deleted") != "" {
				return errNotFound("Photo not found")
			}
			if mime := rec.GetString("mime"); !hasMediaPrefix(mime) {
				return errInvalid("Only photos and videos have a location")
			}
			meta := map[string]any{}
			if raw := rec.GetString("meta"); raw != "" {
				_ = json.Unmarshal([]byte(raw), &meta)
			}
			if meta == nil { // a stored null
				meta = map[string]any{}
			}
			// "geo": the metadata backfills have nothing left to read; "place": the name follows the new position.
			meta["geoSource"], meta["geo"] = GeoSourceManual, 1
			if named {
				meta["place"] = ref
			} else {
				delete(meta, "place")
			}
			b, _ := json.Marshal(meta)
			rec.Set("lat", *in.Lat)
			rec.Set("lon", *in.Lon)
			rec.Set("meta", string(b))
			// The place words follow the new position, so the photo is found by where it is now.
			rec.Set("docText", mediawords.Words(string(b), rec.GetString("takenAt")))
			rec.Set("updatedBy", e.Auth.Id)
			if err := tx.Save(rec); err != nil {
				return err
			}
			changed++
		}
		return nil
	})
	if err != nil {
		return err
	}
	MediaChanged(in.Workspace)
	smart.Touch(in.Workspace)
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{"updated": changed, "place": placeLabelOf(ref, named, e.Request.Header.Get("Accept-Language"))})
}

func hasMediaPrefix(mime string) bool {
	return len(mime) > 6 && (mime[:6] == "image/" || mime[:6] == "video/")
}

func placeLabelOf(ref places.Ref, named bool, acceptLanguage string) string {
	if !named {
		return ""
	}
	return ref.Label(places.PickLanguage(acceptLanguage), places.FormDay, "")
}
