// @file apply.go
// @description Restores one row: one transaction per row makes the missing folders and creates the file item from the stored blob through items.CreateFile (the code an upload ends in), so counters, version rows, search and realtime behave as for an upload.
// Used by: routes.go. Contract: docs/api/suite-restore.md.
//
// Why one transaction per row: a row is the unit Yard reports on and the owner chose, a 1000-row batch must not be lost
// (or hold the database's single writer) because one row fails, and everything that keeps counters right (the item
// hooks that add to the ancestors' sizes, the version row, the blob reference) runs inside the same transaction as
// the item it belongs to, so a failure leaves no folder, item, version or reference of that row behind. The blob row
// is made before it, as in an upload; an unreferenced one is collected after the grace period.
package suiterestore

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/items"
	"drift/internal/uploads"
)

// Results of an apply row.
const (
	Restored = "restored"
	Same     = "same"
	Refused  = "refused"
)

// outcome is what happened to one row.
type outcome struct {
	result string
	as     string
	reason string
}

func refused(reason string) outcome { return outcome{result: Refused, reason: reason} }

// emptySHA is the hash of no bytes: the workspace's row for it has size 0, which WorkspaceHolds does not count.
const emptySHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

// heldBy reports whether the workspace itself already has the blob: its row exists and the store has the bytes. Bytes
// that only another workspace holds do not count, otherwise whoever holds the push key could attach any workspace's
// file by its hash; the caller sends the bytes (the store keeps one copy) and so proves it has them.
func heldBy(svc *uploads.Service, ws, sha string) (bool, error) {
	has, err := svc.Store.Has(sha)
	if err != nil || !has {
		return false, err
	}
	if sha == emptySHA {
		var n int
		err := svc.App.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE workspace = {:ws} AND sha256 = {:sha}").Bind(dbx.Params{"ws": ws, "sha": sha}).Row(&n)
		return n > 0, err
	}
	return svc.Store.WorkspaceHolds(ws, sha)
}

// applyRow restores one parsed row. actor is the user recorded as the creator of what is made.
func applyRow(ctx context.Context, svc *uploads.Service, ws, actor string, p parsed) (outcome, error) {
	has, err := heldBy(svc, ws, p.sha)
	if err != nil {
		return outcome{}, fmt.Errorf("check blob %s: %w", p.sha, err)
	}
	if !has {
		return refused(reasonNoBytes), nil
	}
	// Decide first without writing anything: a file that is already there needs no blob row and no quota.
	l, err := locate(svc.App, ws, p)
	if err != nil {
		return outcome{}, err
	}
	if l.reason != "" {
		return refused(l.reason), nil
	}
	if l.same {
		return outcome{result: Same, as: l.as(p)}, nil
	}

	mime, err := detect(svc, p)
	if err != nil {
		return outcome{}, err
	}
	if holds, err := svc.Store.WorkspaceHolds(ws, p.sha); err != nil {
		return outcome{}, err
	} else if !holds {
		size, err := svc.Store.StoredSize(p.sha)
		if err != nil {
			return outcome{}, err
		}
		if err := svc.CheckQuota(ws, size); err != nil {
			var apiErr *router.ApiError
			if errors.As(err, &apiErr) {
				return refused(apiErr.Message), nil
			}
			return outcome{}, err
		}
	}
	blob, err := svc.Store.Adopt(ctx, ws, p.sha, mime)
	if err != nil {
		return outcome{}, err
	}

	var out outcome
	err = svc.App.RunInTransaction(func(tx core.App) error {
		l, err := locate(tx, ws, p) // again, inside the transaction: the folder tree may have changed since
		if err != nil {
			return err
		}
		switch {
		case l.reason != "":
			out = refused(l.reason)
			return nil
		case l.same:
			out = outcome{result: Same, as: l.as(p)}
			return nil
		}
		parent, err := ensureFolders(tx, actor, ws, l)
		if err != nil {
			return err
		}
		_, final, err := items.CreateFile(tx, items.NewFile{
			Workspace: ws, Parent: parent, Name: l.name, Mime: mime, Actor: actor, Blob: blob, TakenHint: p.modified,
		})
		if err != nil {
			return err
		}
		l.name = final
		out = outcome{result: Restored, as: l.as(p)}
		return nil
	})
	if err != nil {
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) && apiErr.Status < http.StatusInternalServerError {
			return refused(apiErr.Message), nil
		}
		return outcome{}, err
	}
	if out.result == Restored && svc.Enqueue != nil {
		svc.Enqueue(ctx, ws, p.sha, mime)
	}
	return out, nil
}

// detect reads the head of the stored bytes to choose the content type, as an upload does for its staged file.
func detect(svc *uploads.Service, p parsed) (string, error) {
	f, _, err := svc.Store.OpenSeeker(p.sha)
	if err != nil {
		return "", err
	}
	defer f.Close()
	return uploads.DetectMimeReader(f, p.name)
}
