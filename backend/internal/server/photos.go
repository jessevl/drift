// @file photos.go
// @description Wires the Photos groundwork into the server: the data-pack service (manifests, the pack-download job, endpoints), the geocoder's background jobs, People (faces found by Compass; the faces, faces-cluster and faces-purge jobs, the nightly grouping, endpoints), and the start-up steps (load the installed place pack, read the street-service setting, queue the relabel walk when the geocoder changed, resume face scans).
// Used by: server.go (Setup, on serve), routes.go.
package server

import (
	"context"
	"log"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/albums"
	"drift/internal/blobs"
	"drift/internal/compass"
	"drift/internal/config"
	"drift/internal/faces"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/packs"
	"drift/internal/places"
	"drift/internal/smart"
)

// registerPhotos creates the pack service with the place pack and registers the jobs of both. Call before the job manager starts.
func registerPhotos(app core.App, cfg config.Config, manager *jobs.Manager, store *blobs.Store) {
	svc := packs.New(app, "", cfg.PacksDir, cfg.PacksURL)
	svc.SetCheck(places.PackName, places.CheckFile)
	if err := svc.Register(places.PackManifest(), places.BuildNames); err != nil {
		log.Printf("[packs] place pack: %v", err) // a bad manifest must not stop Drift from starting
	}
	svc.RegisterJob(manager)
	ai := registerCompass(app, cfg, manager, store)
	people := faces.New(app, store, manager)
	// Faces are Compass's work: People analyses while Compass offers faces, and the same call brings the
	// picture-search vector when that is on.
	people.Compass = func() faces.Analyzer {
		c := ai.Client()
		if c == nil || !ai.Enabled(compass.FeatureFaces) {
			return nil
		}
		return faces.CompassAnalyzer{Client: c, WithImage: ai.Enabled(compass.FeaturePictures)}
	}
	people.ImageVector = func(workspace, item, version, model string, vec []float32) {
		if err := ai.StoreImageVector(workspace, item, version, model, vec); err != nil {
			log.Printf("[compass] %v", err)
		}
	}
	ai.Ready = people.CompassChanged
	// Names and faces feed smart folders with a person rule and the timeline filtered by person.
	people.Changed = func(workspace string) {
		items.MediaChanged(workspace)
		smart.Touch(workspace)
	}
	people.RegisterJobs(manager)
	people.Schedule()
	gc := places.NewGeocoder(app)
	gc.Changed = func(workspace string) {
		items.MediaChanged(workspace)
		smart.Touch(workspace)
	}
	gc.RegisterJobs(manager)
	// New photos get their street line from the street service (when one is set) on the nightly run.
	jobs.Every(app, "drift_geo_service", "40 3 * * *", func() error {
		if !places.LoadServiceConfig(app).Enabled() {
			return nil
		}
		return places.EnqueueService(context.Background(), manager)
	})
	// A pack that was installed or removed changes which table names the photos: swap it in, then relabel.
	svc.Changed = func(name string) {
		if name != places.PackName {
			return
		}
		if err := places.Reload(svc); err != nil {
			log.Printf("[places] load pack: %v", err)
		}
		if err := places.EnqueueRelabel(context.Background(), app, manager); err != nil {
			log.Printf("[places] relabel after pack change: %v", err)
		}
	}
}

// startPhotos runs once the job manager has started.
func startPhotos(app core.App, manager *jobs.Manager) {
	if svc := packs.Get(app); svc != nil {
		if err := places.Reload(svc); err != nil {
			log.Printf("[places] load pack: %v", err)
		}
		// The face models pack of Drift 0.4.33 and older: faces are Compass's work now.
		if err := svc.Forget("faces"); err != nil {
			log.Printf("[packs] %v", err)
		}
	}
	places.LoadServiceConfig(app)
	if people := faces.Get(app); people != nil {
		people.Start()
	}
	if err := places.RelabelIfStale(context.Background(), app, manager); err != nil {
		log.Printf("[places] relabel at start: %v", err)
	}
}

// registerPhotoRoutes binds the pack and Photos settings endpoints.
func registerPhotoRoutes(r *router.Router[*core.RequestEvent], app core.App) {
	if svc := packs.Get(app); svc != nil {
		svc.RegisterRoutes(r)
	}
	places.RegisterSettingsRoutes(r)
	items.AlbumScope = albums.GeoScope
	if people := faces.Get(app); people != nil {
		people.RegisterRoutes(r)
	}
}
