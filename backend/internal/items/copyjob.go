// @file copyjob.go
// @description The asynchronous copy: copies of more than MaxSyncCopyItems items run as a `copy` job that reports progress.
// Used by: POST /api/items/copy (routes.go), internal/server (RegisterCopyJob).
//
// The job copies in one transaction, exactly like the synchronous path, so a failure leaves nothing behind and the
// counters of the new ancestors change once, by the copied subtree's totals. Progress lives in memory (see
// jobs.Manager.SetProgress) because nothing is committed before the end. The result (the new root ids) is written
// into the job's payload, where GET /api/jobs/{id} finds it.
package items

import (
	"context"
	"encoding/json"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// CopyJob is the job type of the asynchronous copy.
const CopyJob = "copy"

type copyPayload struct {
	IDs    []string `json:"ids"`
	Target string   `json:"target"`
	Actor  string   `json:"actor"`
	Total  int      `json:"total"`
	Result *struct {
		Items []string `json:"items"`
	} `json:"result,omitempty"`
}

// StartCopyJob queues the copy and returns the job's id.
func StartCopyJob(ctx context.Context, m *jobs.Manager, workspace, actor string, ids []string, target string, total int) (string, error) {
	payload, err := json.Marshal(copyPayload{IDs: ids, Target: target, Actor: actor, Total: total})
	if err != nil {
		return "", err
	}
	id := core.GenerateDefaultRandomId()
	// The id doubles as the dedupe target: every copy is its own job.
	if _, err := m.EnqueueSpec(ctx, jobs.Spec{ID: id, Type: CopyJob, Target: id, Workspace: workspace, Payload: string(payload)}); err != nil {
		return "", err
	}
	return id, nil
}

// RegisterCopyJob registers the handler of the copy job.
func RegisterCopyJob(app core.App, m *jobs.Manager) {
	m.Register(CopyJob, func(ctx context.Context, job jobs.Job) error {
		return runCopyJob(app, m, job)
	}, jobs.Options{Concurrency: 1, MaxAttempts: 2, Priority: 5})
}

func runCopyJob(app core.App, m *jobs.Manager, job jobs.Job) error {
	var p copyPayload
	if err := json.Unmarshal([]byte(job.Payload), &p); err != nil {
		return fmt.Errorf("read the payload of copy job %s: %w", job.ID, err)
	}
	if p.Result != nil {
		return nil // finished before a restart interrupted the bookkeeping: do not copy twice
	}
	created, err := copyTree(app, p.Actor, p.IDs, p.Target, 0, func(done, total int) { m.SetProgress(job.ID, done, total) })
	if err != nil {
		return fmt.Errorf("copy job %s: %w", job.ID, err)
	}
	p.Result = &struct {
		Items []string `json:"items"`
	}{Items: created}
	out, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if _, err := app.DB().NewQuery("UPDATE jobs SET payload = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": string(out), "id": job.ID}).Execute(); err != nil {
		return fmt.Errorf("store the result of copy job %s: %w", job.ID, err)
	}
	notifyFolders(app, job.Workspace, p.Target)
	return nil
}
