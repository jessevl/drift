// @file run.go
// @description Runs an import: reads the Planneer data, plans it, creates the target workspace, stores the files, writes the items in one transaction and checks the result. A dry run does everything except keep it.
//
// Order matters. Planning (reading, converting, hashing) touches only the source. The workspace is created first so the
// files have a workspace to belong to; files are stored outside the item transaction (the blob store runs its own),
// then all items go in together. If that transaction fails the new workspace is deleted again, which also releases the
// files. A dry run does the item transaction inside an outer one that it rolls back, and stores no file.
// Used by: command.go and the tests.
package importer

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/realtime"
	"drift/internal/thumbs"
)

// Options say what to import and where to.
type Options struct {
	// Source is the Planneer pb_data directory (it holds data.db and storage/).
	Source string
	// UserEmail is the Drift user who will own the new workspace.
	UserEmail string
	// WorkspaceName names the new Drift workspace; empty uses the Planneer workspace's name.
	WorkspaceName string
	// SourceWorkspace picks the Planneer workspace by id or name; empty is fine when there is only one.
	SourceWorkspace string
	// DryRun reports what would happen and writes nothing.
	DryRun bool
}

var errRollback = errors.New("dry run: rolled back")

// Run imports one Planneer workspace into a new Drift workspace.
func Run(ctx context.Context, app core.App, opts Options) (*Report, error) {
	if opts.Source == "" || opts.UserEmail == "" {
		return nil, errors.New("--source and --user are required")
	}
	user, err := app.FindAuthRecordByEmail("users", opts.UserEmail)
	if err != nil {
		return nil, fmt.Errorf("find the Drift user %q: %w", opts.UserEmail, err)
	}
	src, err := openSource(opts.Source)
	if err != nil {
		return nil, err
	}
	defer src.close()
	sws, err := src.workspace(opts.SourceWorkspace)
	if err != nil {
		return nil, err
	}

	name := strings.TrimSpace(opts.WorkspaceName)
	if name == "" {
		name = sws.Name
	}
	if name == "" {
		name = "Planneer import"
	}
	if r := []rune(name); len(r) > 100 {
		name = string(r[:100])
	}

	rep := newReport()
	rep.SourceWorkspace, rep.Workspace, rep.DryRun = sws.Name, name, opts.DryRun
	pl, err := buildPlan(app, src, sws, rep)
	if err != nil {
		return rep, fmt.Errorf("plan the import: %w", err)
	}

	if opts.DryRun {
		err := app.RunInTransaction(func(tx core.App) error {
			ws, err := createWorkspace(tx, name, user.Id)
			if err != nil {
				return err
			}
			if err := execute(tx, rep, pl, ws, user.Id); err != nil {
				return err
			}
			return errRollback
		})
		if errors.Is(err, errRollback) {
			err = nil
		}
		return rep, err
	}

	ws, err := createWorkspace(app, name, user.Id)
	if err != nil {
		return rep, err
	}
	undo := func(cause error) (*Report, error) {
		if rec, ferr := app.FindRecordById("workspaces", ws); ferr == nil {
			if derr := app.Delete(rec); derr != nil {
				cause = fmt.Errorf("%w (and the half-built workspace %s could not be removed: %v)", cause, ws, derr)
			}
		}
		return rep, cause
	}
	store := blobs.NewStore(app)
	for _, a := range pl.assets.sorted() {
		if err := ingest(ctx, store, ws, a); err != nil {
			return undo(err)
		}
	}
	if err := app.RunInTransaction(func(tx core.App) error { return execute(tx, rep, pl, ws, user.Id) }); err != nil {
		return undo(fmt.Errorf("write the items: %w", err))
	}
	if err := finish(ctx, app, ws, pl); err != nil {
		return rep, err
	}
	return rep, nil
}

func createWorkspace(app core.App, name, owner string) (string, error) {
	col, err := app.FindCachedCollectionByNameOrId("workspaces")
	if err != nil {
		return "", err
	}
	rec := core.NewRecord(col)
	rec.Set("name", name)
	rec.Set("owner", owner)
	if err := app.Save(rec); err != nil {
		return "", fmt.Errorf("create workspace %q: %w", name, err)
	}
	return rec.Id, nil
}

func ingest(ctx context.Context, store *blobs.Store, ws string, a *asset) error {
	rc, err := a.open()
	if err != nil {
		return fmt.Errorf("open file %s: %w", a.SHA, err)
	}
	defer rc.Close()
	b, err := store.Ingest(ctx, ws, rc, a.Mime)
	if err != nil {
		return fmt.Errorf("store file %s: %w", a.SHA, err)
	}
	if b.SHA256 != a.SHA {
		return fmt.Errorf("file %s changed while it was being imported", a.SHA)
	}
	return nil
}

// finish recounts the workspace, checks the counters, merges the search index segments and queues the thumbnails.
func finish(ctx context.Context, app core.App, ws string, pl *plan) error {
	if _, err := items.Recount(app, ws); err != nil {
		return fmt.Errorf("recount: %w", err)
	}
	bad, err := items.CheckCounters(app, ws)
	if err != nil {
		return fmt.Errorf("check counters: %w", err)
	}
	if len(bad) > 0 {
		return fmt.Errorf("counters differ from a recount after the import (first: %s)", bad[0].Name)
	}
	// Every row went in through the triggers that keep the search tables current, so nothing needs re-indexing;
	// 'optimize' merges the many small segments a bulk insert leaves.
	for _, t := range []string{"items_fts", "items_name_fts", "tasks_fts"} {
		if _, err := app.DB().NewQuery(fmt.Sprintf("INSERT INTO %s(%s) VALUES ('optimize')", t, t)).Execute(); err != nil {
			return fmt.Errorf("optimize %s: %w", t, err)
		}
	}
	for _, a := range pl.assets.sorted() {
		if thumbs.KindOf(a.Mime) == thumbs.KindNone {
			continue
		}
		spec := jobs.Spec{Type: thumbs.JobType, Target: a.SHA, Workspace: ws}
		if _, err := jobs.Enqueue(ctx, app, time.Now(), spec, nil); err != nil {
			return fmt.Errorf("queue thumbnails of %s: %w", a.SHA, err)
		}
	}
	var roots []string
	if err := app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND parent = '' AND deleted = ''").Bind(dbx.Params{"ws": ws}).Column(&roots); err == nil {
		realtime.NotifyFolders(app, ws, append(roots, "")...)
	}
	return nil
}
