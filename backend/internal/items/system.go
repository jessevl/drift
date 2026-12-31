// @file system.go
// @description System content of a workspace: the Pages, Tasks and Whiteboards folders, Pages/Journal and Tasks/Inbox.dtasks, and workspace deletion.
// Used by: RegisterHooks.
//
// System items are created with every workspace. They cannot be renamed, moved or deleted (403); everything else about
// them behaves like ordinary items.
package items

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/types"
)

// System values of items.system.
const (
	SystemPages       = "pages"
	SystemTasks       = "tasks"
	SystemWhiteboards = "whiteboards"
	SystemBases       = "bases"
	SystemJournal     = "journal"
	SystemInbox       = "inbox"
	SystemSmart       = "smart"
)

// emptyTasksDoc is the document of a new task list: tasks themselves are rows of the tasks collection.
const emptyTasksDoc = `{"sections":[],"viewSettings":{}}`

func registerWorkspaceHooks(app core.App) {
	// Priority 10 runs inside the workspaces package's hook (priority 0), so the system content is created in the
	// same transaction as the workspace and its owner membership.
	app.OnRecordCreateExecute("workspaces").Bind(&hook.Handler[*core.RecordEvent]{
		Id:       "drift_system_content",
		Priority: 10,
		Func: func(e *core.RecordEvent) error {
			if err := e.Next(); err != nil {
				return err
			}
			return CreateSystemContent(e.App, e.Record.Id, e.Record.GetString("owner"))
		},
	})

	// Priority 101 runs inside PocketBase's delete transaction, after the workspaces package removed the memberships.
	app.OnRecordDeleteExecute("workspaces").Bind(&hook.Handler[*core.RecordEvent]{
		Id:       "drift_workspace_items_cascade",
		Priority: 101,
		Func: func(e *core.RecordEvent) error {
			if err := deleteWorkspaceItems(e.App, e.Record.Id); err != nil {
				return err
			}
			return e.Next()
		},
	})
}

// CreateSystemContent creates the system folders and the inbox in a workspace.
func CreateSystemContent(app core.App, workspace, owner string) error {
	create := func(parent, name, itemType, system, doc string) (string, error) {
		col, err := app.FindCachedCollectionByNameOrId("items")
		if err != nil {
			return "", err
		}
		rec := core.NewRecord(col)
		rec.Set("workspace", workspace)
		rec.Set("parent", parent)
		rec.Set("name", name)
		rec.Set("type", itemType)
		rec.Set("system", system)
		if doc != "" {
			rec.Set("doc", doc)
		}
		if owner != "" {
			rec.Set("createdBy", owner)
			rec.Set("updatedBy", owner)
		}
		if err := app.Save(rec); err != nil {
			return "", fmt.Errorf("create system item %s: %w", name, err)
		}
		return rec.Id, nil
	}

	pages, err := create("", "Pages", types.TypeFolder, SystemPages, "")
	if err != nil {
		return err
	}
	tasks, err := create("", "Tasks", types.TypeFolder, SystemTasks, "")
	if err != nil {
		return err
	}
	if _, err := create("", "Whiteboards", types.TypeFolder, SystemWhiteboards, ""); err != nil {
		return err
	}
	if _, err := create("", "Bases", types.TypeFolder, SystemBases, ""); err != nil {
		return err
	}
	if _, err := create(pages, "Journal", types.TypeFolder, SystemJournal, ""); err != nil {
		return err
	}
	_, err = create(tasks, "Inbox.dtasks", types.TypeTasks, SystemInbox, emptyTasksDoc)
	return err
}

// deleteWorkspaceItems removes every item of a workspace and its dependents with a few statements, then the
// workspace's blob rows. The stored bytes are swept by `gc` jobs queued in the same transaction.
func deleteWorkspaceItems(app core.App, workspace string) error {
	if err := deleteWhere(app, "workspace = {:ws}", dbx.Params{"ws": workspace}, blobs.AfterGrace); err != nil {
		return err
	}
	SearchStale(workspace)
	return blobs.DropWorkspace(app, workspace, func(sha string) error {
		_, err := jobs.Enqueue(context.Background(), app, now(), jobs.Spec{Type: blobs.SweepJob, Target: sha} /* no workspace: the job must outlive it */, nil)
		return err
	})
}

// EnsureSmartHome returns the id of the workspace's "Smart folders" system folder, creating it on first use (unlike
// the Pages and Tasks folders, which every workspace starts with, it is only made once someone saves a smart folder).
func EnsureSmartHome(app core.App, workspace, actor string) (string, error) {
	var id string
	err := app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND system = {:s} AND deleted = ''").
		Bind(dbx.Params{"ws": workspace, "s": SystemSmart}).Row(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	err = app.RunInTransaction(func(tx core.App) error {
		col, err := tx.FindCachedCollectionByNameOrId("items")
		if err != nil {
			return err
		}
		rec := core.NewRecord(col)
		rec.Set("workspace", workspace)
		rec.Set("parent", "")
		rec.Set("name", "Smart folders")
		rec.Set("type", types.TypeFolder)
		rec.Set("system", SystemSmart)
		if actor != "" {
			rec.Set("createdBy", actor)
			rec.Set("updatedBy", actor)
		}
		if err := tx.Save(rec); err != nil {
			return fmt.Errorf("create the Smart folders folder: %w", err)
		}
		id = rec.Id
		return nil
	})
	return id, err
}
