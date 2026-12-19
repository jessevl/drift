// @file album.go
// @description POST /api/memories/{id}/save-album: turns a memory into an album. By default a smart album whose rules are the memory's (taken between its days, near its area for a trip); with `snapshot: true` a manual album holding the memory's photos (its story selection for Highlights), up to 5,000.
// Used by: routes.go.
//
// A smart album keeps following the library (a late import of that week joins it). The `not a screenshot` condition of
// a memory has no smart-folder rule, so the saved album may include screenshots of those days; a snapshot does not.
package memories

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/albumdoc"
	"drift/internal/albums"
	"drift/internal/items"
	"drift/internal/places"
	"drift/internal/smart"
	"drift/internal/types"
)

// maxSnapshot is how many photos a snapshot album takes.
const maxSnapshot = 5000

// smartRules writes the memory's rules as a smart-folder document that shows photos only.
func (r Rules) smartRules(label string) (json.RawMessage, error) {
	from, ok1 := parseTime(r.From)
	to, ok2 := parseTime(r.To)
	if !ok1 || !ok2 {
		return nil, fmt.Errorf("memory rules have no dates")
	}
	rules := []map[string]any{{
		"field": "taken", "op": "between",
		"value": map[string]string{"from": from.Format("2006-01-02"), "to": to.Add(-time.Millisecond).Format("2006-01-02")},
	}}
	if r.Near != nil {
		b := r.Near
		lat, lon := (b.MinLat+b.MaxLat)/2, (b.MinLon+b.MaxLon)/2
		radius := math.Ceil(places.Haversine(lat, lon, b.MaxLat, b.MaxLon)) + 1
		rules = append(rules, map[string]any{
			"field": "place", "op": "near",
			"value": map[string]any{"lat": lat, "lon": lon, "radiusKm": math.Min(math.Max(radius, 1), smart.MaxRadiusKm), "label": label},
		})
	}
	doc := map[string]any{
		"version": 1, "show": []string{"photo"}, "scope": map[string]string{"kind": "workspace"},
		"root":      map[string]any{"op": "all", "rules": rules},
		"display":   map[string]string{"view": "grid", "groupBy": "none", "sortBy": "taken", "sortDir": "asc"},
		"placement": map[string]any{"sidebar": false, "rail": false, "home": false, "today": false, "badge": "quiet"},
	}
	return json.Marshal(doc)
}

func saveAlbum(e *core.RequestEvent) error {
	rec, err := memoryOf(e)
	if err != nil {
		return err
	}
	var body struct {
		Snapshot bool `json:"snapshot"`
	}
	_ = e.BindBody(&body)
	var rules Rules
	if err := rec.UnmarshalJSONField("rules", &rules); err != nil {
		return e.InternalServerError("", fmt.Errorf("memory %s has broken rules: %w", rec.Id, err))
	}
	workspace := rec.GetString("workspace")
	name := rec.GetString("kicker") + " · " + rec.GetString("title")

	var doc json.RawMessage
	var photos []string
	if body.Snapshot {
		doc = json.RawMessage(albumdoc.EmptyDoc)
		if rules.Order == "highlights" {
			if photos, err = storyOf(e.App, rec, rules); err != nil {
				return err
			}
		} else if photos, err = rules.Page(e.App, workspace, "", "", maxSnapshot); err != nil {
			return err
		}
	} else {
		smartDoc, err := rules.smartRules(rec.GetString("title"))
		if err != nil {
			return e.InternalServerError("", err)
		}
		doc, _ = json.Marshal(map[string]any{"version": 1, "kind": albumdoc.KindSmart, "rules": smartDoc})
	}

	var id string
	err = e.App.RunInTransaction(func(tx core.App) error {
		var err error
		id, _, err = items.CreateNative(tx, items.NewNative{Workspace: workspace, Name: name, Type: types.TypeAlbum, Actor: e.Auth.Id, Doc: doc})
		if err != nil {
			return err
		}
		if len(photos) > 0 {
			_, err = albums.AddPhotos(tx, workspace, id, e.Auth.Id, photos)
		}
		return err
	})
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]string{"id": id})
}
