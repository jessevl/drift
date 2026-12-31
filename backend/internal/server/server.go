// @file server.go
// @description Setup wires hooks, middleware, and routes onto a PocketBase app; cmd/drift calls it once.
// Based on planneer@a73f6b2:backend/main.go
//
// Used by: cmd/drift.
package server

import (
	"context"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	kitmw "github.com/jessevl/frameer/go/middleware"
	kitstatic "github.com/jessevl/frameer/go/static"

	"drift/internal/accounts"
	"drift/internal/activity"
	"drift/internal/analyze"
	"drift/internal/archive"
	"drift/internal/auth"
	"drift/internal/bases"
	"drift/internal/blobs"
	"drift/internal/compass"
	"drift/internal/config"
	"drift/internal/doclog"
	"drift/internal/extract"
	"drift/internal/faces"
	"drift/internal/filesguard"
	"drift/internal/index"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/linked"
	"drift/internal/memories"
	"drift/internal/office"
	"drift/internal/realtime"
	"drift/internal/seed"
	"drift/internal/setup"
	"drift/internal/smart"
	smartengine "drift/internal/smart/engine"
	"drift/internal/suite"
	"drift/internal/thumbs"
	"drift/internal/uploads"
	"drift/internal/versions"
	"drift/internal/webdav"
	"drift/internal/workspaces"
)

// Setup registers all of Drift's hooks and, on serve, its middleware, routes and background workers.
func Setup(app core.App, cfg config.Config, version string) {
	logMask.Register(app)
	if cfg.IgnoredEnv != "" {
		log.Printf("[config] ignoring %s: Drift does not connect to a document server, Office files open in the built-in editor", cfg.IgnoredEnv)
	}
	managed := suite.New(cfg, slog.Default())
	managed.RegisterHooks(app)
	accounts.RegisterHooks(app, managed.On())
	auth.RegisterHooks(app, cfg)
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)
	bases.RegisterHooks(app)
	smartengine.RegisterHooks(app)
	hub := realtime.Register(app)
	seed.RegisterHooks(app, time.Now)
	if cfg.Demo {
		seed.RegisterDemo(app, cfg.DemoPassword, time.Now)
	}
	store, manager, uploadSvc := registerBackground(app, cfg)
	registerPhotos(app, cfg, manager, store)
	indexer := index.Register(app, items.Epoch)
	linkedSvc := newLinked(app, cfg, uploadSvc, manager)
	office.RegisterJobs(app)

	bindSuperuserHomeOnly(app, managed)

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		if err := items.CheckSQLite(app); err != nil {
			return err
		}
		// Before anything writes: a missing or swapped files disk must stop the start (Yard storage guard).
		if err := filesguard.Check(app); err != nil {
			return fmt.Errorf("storage guard: %w", err)
		}
		if err := accounts.CreateOwnerFromEnv(app, cfg, app.Logger()); err != nil {
			return fmt.Errorf("initial owner: %w", err)
		}
		if setup.NeedsOwnerLink(app, cfg) {
			addr := ""
			if se.Server != nil {
				addr = se.Server.Addr
			}
			if err := printOwnerLink(app, cfg, addr); err != nil {
				return fmt.Errorf("owner link: %w", err)
			}
		}
		if err := accounts.ResetPassword(app, cfg, app.Logger(), managed.On()); err != nil {
			return fmt.Errorf("reset admin password: %w", err)
		}
		if managed.On() {
			// Under Yard the database admin is its own account, off until Yard switches it on: no other superuser stays.
			if err := accounts.ManagedStart(app, app.Logger()); err != nil {
				return fmt.Errorf("managed accounts: %w", err)
			}
		} else if err := accounts.EnsureOwnerSuperuser(app, app.Logger()); err != nil {
			return fmt.Errorf("owner superuser: %w", err)
		}
		if err := applyPublicURL(app, cfg); err != nil {
			return fmt.Errorf("public url: %w", err)
		}
		if err := manager.Start(context.Background()); err != nil {
			return err
		}
		indexer.Start() // after the storage guard: a missing files disk stopped the start above
		startScreenshotBackfill(app, manager)
		startGPSBackfill(app, manager)
		startWordsBackfill(app, manager)
		startTZBackfill(app, manager)
		startDatesBackfill(app, manager)
		startCompass(app)
		startPhotos(app, manager)
		startReprocess(app, manager)
		if t := doclog.Get(app); t != nil {
			if err := t.Recover(); err != nil {
				log.Printf("[doclog] %v", err)
			}
		}
		hub.Start()
		if managed.On() {
			// PocketBase would make a temporary installer superuser and print a /_/ link when none exists: never under Yard.
			se.InstallerFunc = nil
		} else {
			se.InstallerFunc = printInstallerLink
		}

		// Security first, so even the health response carries the headers.
		authLimiter, err := newAuthLimiter(app)
		if err != nil {
			return err
		}
		se.Router.Bind(forgetDeadTokenMiddleware())
		se.Router.BindFunc(securityMiddleware(app, cfg, authLimiter, managed))
		se.Router.BindFunc(kitmw.Health(version, nil))
		up, err := uploads.New(uploadSvc)
		if err != nil {
			return err
		}
		dav := webdav.New(app, store, uploadSvc, webdav.NewPasswords(app), webdav.Options{RatePerSecond: cfg.WebDAVRate, LogRequests: cfg.WebDAVLog})
		if err := dav.PersistLimits(); err != nil {
			return err
		}
		registerFlusher(app, dav)
		editor := office.NewService(app, store, uploadSvc)
		editor.DAVLocks = dav
		if err := registerRoutes(se.Router, app, cfg, version, store, manager, up, uploadSvc, dav, editor, linkedSvc, managed, staticHandler(kitstatic.FrontendFS(cfg.FrontendDir))); err != nil {
			return err
		}
		return se.Next()
	})
	app.OnTerminate().BindFunc(func(e *core.TerminateEvent) error {
		hub.Stop()
		manager.Stop()
		flushLimiters(app)
		return e.Next()
	})
}

// newLinked builds the linked-folder service from DRIFT_LINKED. A malformed value links nothing and says why: a typo
// must not stop Drift from starting, and must not expose a folder under the wrong name.
// analyzeEnqueuer queues the analyze job for a blob and logs a failure to.
func analyzeEnqueuer(manager *jobs.Manager) func(workspace, sha, mime string) {
	return func(workspace, sha, mime string) {
		if err := analyze.Enqueue(context.Background(), manager, workspace, sha, mime); err != nil {
			log.Printf("[analyze] queue %s: %v", sha, err)
		}
	}
}

func newLinked(app core.App, cfg config.Config, up *uploads.Service, manager *jobs.Manager) *linked.Service {
	folders, err := linked.Parse(cfg.Linked)
	if err != nil {
		log.Printf("[linked] %v; no folders are linked", err)
		folders = nil
	}
	svc := &linked.Service{App: app, Folders: folders, Uploads: up, Gen: thumbs.NewGenerator(), CacheDir: filepath.Join(app.DataDir(), "linked-cache")}
	app.OnTerminate().BindFunc(func(e *core.TerminateEvent) error {
		if err := svc.Gen.Close(); err != nil {
			log.Printf("[linked] close: %v", err)
		}
		return e.Next()
	})
	svc.RegisterJobs(manager)
	return svc
}

// registerBackground creates the blob store and the job queue with its handlers and scheduled tasks.
func registerBackground(app core.App, cfg config.Config) (*blobs.Store, *jobs.Manager, *uploads.Service) {
	manager := jobs.New(app, cfg.JobWorkers)
	store := blobs.NewStore(app)
	store.S3Redirect = cfg.S3Redirect
	items.RegisterCopyJob(app, manager)
	bases.RegisterJobs(app, manager)
	versions.RegisterJobs(app)
	history := doclog.New(app, store)
	if cfg.DocSnapshotIdle > 0 {
		history.Idle = cfg.DocSnapshotIdle
	}
	history.UseTimers = true
	history.RegisterJobs(manager)
	activity.RegisterJobs(app)

	gen := thumbs.NewGenerator()
	// Both jobs write listed fields with SQL (thumbnails, dates, text), so cached listings of the folders are told.
	listingChanged := func(sha string) { items.BlobItemsChanged(app, sha) }
	// Dates, marks and positions are SQL writes: cached Photos summaries and smart-folder answers must be rebuilt.
	workspaceChanged := func(workspace string) {
		items.MediaChanged(workspace)
		smart.Touch(workspace)
	}
	// The analyze job reads the small variants the thumbnail job makes and the group keys the extract job finds, so both queue it.
	analyzeBlob := analyzeEnqueuer(manager)
	(&thumbs.Worker{Store: store, Gen: gen, Changed: listingChanged, Analyze: analyzeBlob}).Register(manager)
	// The faces step runs inside analyze; the People service is created with the packs (photos.go), so it is looked up per call.
	facesStep := func(ctx context.Context, workspace, item string) error {
		// A new photo is also read for picture search (after People, whose Compass call may bring its vector).
		defer compass.Get(app).Wake(workspace)
		if svc := faces.Get(app); svc != nil {
			return svc.Step(ctx, workspace, item)
		}
		return nil
	}
	(&analyze.Worker{Store: store, Changed: listingChanged, WorkspaceChanged: workspaceChanged, Faces: facesStep}).Register(manager)
	extractor := &extract.Worker{Store: store, PDF: gen, Changed: listingChanged, WorkspaceChanged: workspaceChanged, Analyze: analyzeBlob,
		Extracted: func(workspace string) { compass.Get(app).Wake(workspace) }}
	extractor.Register(manager)
	extractor.RegisterBackfill(manager)
	extractor.RegisterGPSBackfill(manager)
	extractor.RegisterTZBackfill(manager)
	extractor.RegisterDatesBackfill(manager)
	extractor.RegisterWordsBackfill(manager)
	// Memories: a run per workspace at start-up and nightly, and one shortly after a batch of 20 or more photos was read.
	memories.RegisterJobs(app, manager)
	memories.Schedule(app, manager)
	batches := memories.NewDebouncer(func(workspace string) {
		if err := memories.Enqueue(context.Background(), manager, workspace); err != nil {
			log.Printf("[memories] queue %s: %v", workspace, err)
		}
	})
	extractor.PhotoExtracted = batches.Note
	// The memories are built from the photos Photos shows, so a change of the Photos folders builds them again.
	items.PhotoScopeChanged = func(workspace string) {
		if err := memories.Enqueue(context.Background(), manager, workspace); err != nil {
			log.Printf("[memories] queue %s: %v", workspace, err)
		}
	}
	extractor.RegisterReprocess(manager)
	// The PDF renderer holds a WebAssembly runtime once a PDF has been seen.
	app.OnTerminate().BindFunc(func(e *core.TerminateEvent) error {
		if err := gen.Close(); err != nil {
			log.Printf("[thumbs] close: %v", err)
		}
		return e.Next()
	})
	manager.Register(blobs.SweepJob, func(ctx context.Context, job jobs.Job) error {
		return store.Sweep(ctx, job.Target)
	}, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -20})
	store.SweepLater = func(sha string) error {
		_, err := manager.Enqueue(context.Background(), blobs.SweepJob, sha, store.Now().Add(time.Minute))
		return err
	}
	registerFree(manager, store)

	// A new blob (or a placeholder that just received its bytes) gets thumbnails if its type has them.
	store.AfterIngest = func(ctx context.Context, b *blobs.Blob) {
		if err := thumbs.Enqueue(ctx, manager, b.Workspace, b.SHA256, b.Mime); err != nil {
			log.Printf("[thumbs] queue %s: %v", b.SHA256, err)
		}
		if err := extract.Enqueue(ctx, manager, b.Workspace, b.SHA256, b.Mime); err != nil {
			log.Printf("[extract] queue %s: %v", b.SHA256, err)
		}
	}

	jobs.Every(app, "drift_blob_gc", "30 3 * * *", func() error {
		n, err := store.CollectGarbage(context.Background(), store.Now().Add(-blobs.GCGrace).UTC().Format("2006-01-02 15:04:05.000Z"))
		if n > 0 {
			log.Printf("[blobs] collected %d unreferenced blobs", n)
		}
		return err
	})
	jobs.Every(app, "drift_jobs_prune", "45 3 * * *", manager.Prune)

	svc := &uploads.Service{
		App: app, Store: store, DefaultQuota: cfg.DefaultQuotaBytes,
		Enqueue: func(ctx context.Context, workspace, sha, mime string) {
			// The blob's own ingest queues a job too, but the item only exists now: this run attaches the thumbnails to it.
			if err := thumbs.Enqueue(ctx, manager, workspace, sha, mime); err != nil {
				log.Printf("[thumbs] queue %s: %v", sha, err)
			}
			if err := extract.Enqueue(ctx, manager, workspace, sha, mime); err != nil {
				log.Printf("[extract] queue %s: %v", sha, err)
			}
		},
	}
	jobs.Every(app, "drift_upload_sweep", "0 4 * * *", func() error {
		n, err := uploads.SweepStale(app)
		if n > 0 {
			log.Printf("[uploads] removed %d abandoned upload files", n)
		}
		return err
	})
	archive.New(app, store, svc).RegisterJobs(manager)
	return store, manager, svc
}

// ownerLinkOut is where the owner link goes (tests capture it).
var ownerLinkOut io.Writer = os.Stdout

// printOwnerLink mints this start's owner link and prints it to stdout (not the log: the link is a credential, and
// the log is kept in the database).
func printOwnerLink(app core.App, cfg config.Config, addr string) error {
	path, err := setup.MintOwnerLink(app)
	if err != nil {
		return err
	}
	base := cfg.PublicURL
	if base == "" {
		_, port, _ := net.SplitHostPort(addr)
		if port == "" {
			port = "8090"
		}
		base = "http://localhost:" + port
	}
	fmt.Fprintf(ownerLinkOut, "\nDrift has no owner yet. Open %s%s to create the owner (the link works once, for 24 hours).\n\n", base, path)
	return nil
}
