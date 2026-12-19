// @file main.go
// @description Drift entry point: loads config and wires PocketBase, migrations, and the server package.
// Based on planneer@a73f6b2:backend/main.go
//
// Only wiring lives here; feature code goes under backend/internal/<area>/.
package main

import (
	"log"
	"os"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/plugins/migratecmd"

	"drift/internal/config"
	"drift/internal/importer"
	"drift/internal/index"
	"drift/internal/memory"
	"drift/internal/restore"
	"drift/internal/seed"
	"drift/internal/server"

	// Migrations register themselves in init().
	_ "drift/migrations"
)

// Version is set at build time with -ldflags "-X main.Version=...".
var Version = "dev"

func main() {
	// `drift tree` runs without PocketBase's own start: it must not create or open a data folder of its own.
	if len(os.Args) > 1 && os.Args[1] == "tree" {
		os.Exit(restore.Main(os.Args[2:], os.Stdout, os.Stderr))
	}
	cfg := config.Load(os.Getenv)
	if err := cfg.Validate(); err != nil {
		log.Fatalf("drift: %v", err)
	}
	memory.Configure(os.Getenv)
	if addr := os.Getenv("DRIFT_PPROF"); addr != "" {
		memory.ServePprof(addr)
	}

	// `go run` builds into the temp dir; treat it as development so automigrate and the admin UI work out of the box.
	cfg.Dev = cfg.Dev || strings.HasPrefix(os.Args[0], os.TempDir())

	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDev: cfg.Dev})

	migratecmd.MustRegister(app, app.RootCmd, migratecmd.Config{
		Dir:         "migrations",
		Automigrate: cfg.Dev,
	})

	server.Setup(app, cfg, Version)
	seed.RegisterCommand(app, app.RootCmd)
	index.RegisterCommand(app, app.RootCmd)

	// With DRIFT_DEMO=1 the import can be prepared before the server has ever run: the demo user it needs is created first.
	var prepareImport func(core.App) error
	if cfg.Demo {
		password := cfg.DemoPassword
		if password == "" {
			password = seed.DefaultDemoPassword
		}
		prepareImport = func(a core.App) error { return seed.EnsureDemoUser(a, password) }
	}
	importer.RegisterCommand(app, app.RootCmd, prepareImport)

	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}
