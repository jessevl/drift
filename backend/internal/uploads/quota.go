// @file quota.go
// @description Workspace storage quota: the limit (a workspace override or the server default) and the check run before bytes are accepted.
// Used by: tus.go, batch.go.
package uploads

import (
	"fmt"
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// Limit returns the workspace's storage limit in bytes; 0 means unlimited.
func (s *Service) Limit(workspace string) (int64, error) {
	var w struct {
		Quota int64 `db:"quotaBytes"`
		Used  int64 `db:"storageUsed"`
	}
	if err := s.App.DB().NewQuery("SELECT COALESCE(quotaBytes, 0) AS quotaBytes, COALESCE(storageUsed, 0) AS storageUsed FROM workspaces WHERE id = {:id}").
		Bind(dbx.Params{"id": workspace}).One(&w); err != nil {
		return 0, fmt.Errorf("read quota of %s: %w", workspace, err)
	}
	if w.Quota > 0 {
		return w.Quota, nil
	}
	return s.DefaultQuota, nil
}

// Usage returns what the workspace stores and its limit (0 is no limit), in one read.
func (s *Service) Usage(workspace string) (used, limit int64, err error) {
	var w struct {
		Quota int64 `db:"quotaBytes"`
		Used  int64 `db:"storageUsed"`
	}
	if err := s.App.DB().NewQuery("SELECT COALESCE(quotaBytes, 0) AS quotaBytes, COALESCE(storageUsed, 0) AS storageUsed FROM workspaces WHERE id = {:id}").
		Bind(dbx.Params{"id": workspace}).One(&w); err != nil {
		return 0, 0, fmt.Errorf("read storage use of %s: %w", workspace, err)
	}
	if w.Quota > 0 {
		return w.Used, w.Quota, nil
	}
	return w.Used, s.DefaultQuota, nil
}

// Free returns how many more bytes the workspace may store, or ok=false when it has no limit. Writers that stream a
// body of unknown length (a chunked PutFile) count against it while they read.
func (s *Service) Free(workspace string) (free int64, limited bool, err error) {
	limit, err := s.Limit(workspace)
	if err != nil || limit == 0 {
		return 0, false, err
	}
	var used int64
	if err := s.App.DB().NewQuery("SELECT COALESCE(storageUsed, 0) FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": workspace}).Row(&used); err != nil {
		return 0, false, fmt.Errorf("read storage used by %s: %w", workspace, err)
	}
	return max(limit-used, 0), true, nil
}

// CheckQuota fails with 413 when storing incoming more bytes would exceed the workspace's limit. Deduplicated
// uploads need less than this, but the size is all that is known when an upload starts.
func (s *Service) CheckQuota(workspace string, incoming int64) error {
	limit, err := s.Limit(workspace)
	if err != nil || limit == 0 {
		return err
	}
	var used int64
	if err := s.App.DB().NewQuery("SELECT COALESCE(storageUsed, 0) FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": workspace}).Row(&used); err != nil {
		return fmt.Errorf("read storage used by %s: %w", workspace, err)
	}
	if used+incoming > limit {
		return router.NewApiError(http.StatusRequestEntityTooLarge,
			fmt.Sprintf("Not enough storage: this upload needs %s, and %s of %s is free.", formatBytes(incoming), formatBytes(max(limit-used, 0)), formatBytes(limit)), nil)
	}
	return nil
}

// formatBytes writes a size for error messages ("1.5 GB").
func formatBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %cB", float64(n)/float64(div), "KMGTPE"[exp])
}
