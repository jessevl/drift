// @file archive.go
// @description Compress and extract as background jobs: "Compress" stores a selection as Archive.zip next to it, "Extract here" unpacks a zip into a new folder next to the zip.
// Used by: internal/server (Register, RegisterRoutes).
//
// Both run in the job queue and report progress through GET /api/jobs/{id}. Compress writes the same archive the zip
// download streams (export.Selection) into a staged file and stores it through the upload path, so quota, versions
// and thumbnails behave as for any upload. Extract checks the limits first (limits.go), then stores every file
// through the same path, so native packages inside a zip (.dpage, .dtasks) become native items. Neither job is
// atomic: a failure part-way leaves what was already stored, and a job interrupted by a restart runs again from the
// start (Extract then makes a second folder "Name (2)").
package archive

import (
	"archive/zip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/export"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/realtime"
	"drift/internal/types"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

// Job types.
const (
	CompressJob = "zip_compress"
	ExtractJob  = "zip_extract"
)

// MaxCompressRoots bounds how many items one compress request may name (the zip download's limit).
const MaxCompressRoots = 5000

// ArchiveName is the file a selection is compressed to.
const ArchiveName = "Archive.zip"

// Service owns the two jobs.
type Service struct {
	App     core.App
	Store   *blobs.Store
	Uploads *uploads.Service
	Limits  Limits
}

// New creates the service with the default limits.
func New(app core.App, store *blobs.Store, up *uploads.Service) *Service {
	return &Service{App: app, Store: store, Uploads: up, Limits: DefaultLimits}
}

// RegisterJobs registers the handlers. Neither retries: a half-finished run would only repeat its side effects.
func (s *Service) RegisterJobs(m *jobs.Manager) {
	m.Register(CompressJob, func(ctx context.Context, job jobs.Job) error { return s.runCompress(ctx, m, job) }, jobs.Options{Concurrency: 1, MaxAttempts: 1, Priority: 5})
	m.Register(ExtractJob, func(ctx context.Context, job jobs.Job) error { return s.runExtract(ctx, m, job) }, jobs.Options{Concurrency: 1, MaxAttempts: 1, Priority: 5})
}

// RegisterRoutes binds the endpoints that start the jobs.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.POST("/api/archive/compress", s.compress).Bind(auth)
	r.POST("/api/items/{id}/extract", s.extract).Bind(auth)
}

type payload struct {
	IDs    []string `json:"ids,omitempty"`
	Item   string   `json:"item,omitempty"`
	Actor  string   `json:"actor"`
	Total  int      `json:"total,omitempty"`
	Result *result  `json:"result,omitempty"`
}

// result is what GET /api/jobs/{id} returns under "result".
type result struct {
	// Items holds the new item: the archive, or the folder the files went into.
	Items []string `json:"items"`
	Name  string   `json:"name"`
	// Files is how many files were stored by an extract; Skipped how many could not be (invalid names, quota).
	Files   int `json:"files,omitempty"`
	Skipped int `json:"skipped,omitempty"`
}

func (s *Service) start(ctx context.Context, jobType, workspace string, p payload) (string, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	id := core.GenerateDefaultRandomId()
	m := jobs.Get(s.App)
	if m == nil {
		return "", errors.New("the job queue is not running")
	}
	if _, err := m.EnqueueSpec(ctx, jobs.Spec{ID: id, Type: jobType, Target: id, Workspace: workspace, Payload: string(raw)}); err != nil {
		return "", err
	}
	return id, nil
}

// --- compress ---------------------------------------------------------------------------------------------------

func (s *Service) compress(e *core.RequestEvent) error {
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := e.BindBody(&body); err != nil || len(body.IDs) == 0 {
		return e.BadRequestError("Send {\"ids\": [...]}", nil)
	}
	if len(body.IDs) > MaxCompressRoots {
		return e.BadRequestError(fmt.Sprintf("At most %d items per archive", MaxCompressRoots), nil)
	}
	sel, err := export.LoadSelection(e.App.DB(), body.IDs)
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, sel.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	id, err := s.start(e.Request.Context(), CompressJob, sel.Workspace, payload{IDs: body.IDs, Actor: e.Auth.Id, Total: len(body.IDs)})
	if err != nil {
		return e.InternalServerError("Failed to start the archive", err)
	}
	return e.JSON(http.StatusAccepted, map[string]any{"job": id})
}

func (s *Service) runCompress(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var p payload
	if err := json.Unmarshal([]byte(job.Payload), &p); err != nil {
		return fmt.Errorf("read the payload of compress job %s: %w", job.ID, err)
	}
	sel, err := export.LoadSelection(s.App.DB(), p.IDs)
	if err != nil {
		return err
	}
	staged, size, err := s.stageArchive(sel, func(done, total int) { m.SetProgress(job.ID, done, total) })
	if err != nil {
		return err
	}
	defer os.Remove(staged)
	if err := s.Uploads.CheckQuota(sel.Workspace, size); err != nil {
		return friendly(err)
	}
	res, err := s.Uploads.Complete(ctx, uploads.Input{Workspace: sel.Workspace, Parent: sel.Parent, Name: ArchiveName, Conflict: uploads.Suffix, Actor: p.Actor, Path: staged})
	if err != nil {
		return fmt.Errorf("store the archive: %w", err)
	}
	if res.Status == uploads.Failed {
		return errors.New(res.Error)
	}
	return s.finish(job, p, &result{Items: []string{res.Item}, Name: res.Name}, sel.Workspace, sel.Parent)
}

// stageArchive writes the selection's zip to a temporary file.
func (s *Service) stageArchive(sel *export.Selection, progress func(done, total int)) (string, int64, error) {
	f, err := s.tempFile("compress-*.zip")
	if err != nil {
		return "", 0, err
	}
	if err := sel.Write(f, s.App.DB(), s.Store, progress); err != nil {
		f.Close()
		os.Remove(f.Name())
		return "", 0, fmt.Errorf("write the archive: %w", err)
	}
	info, err := f.Stat()
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(f.Name())
		return "", 0, err
	}
	return f.Name(), info.Size(), nil
}

func (s *Service) tempFile(pattern string) (*os.File, error) {
	dir := filepath.Join(s.App.DataDir(), "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return os.CreateTemp(dir, pattern)
}

// finish stores the job's result in its payload, where GET /api/jobs/{id} finds it, and tells realtime the folder changed.
func (s *Service) finish(job jobs.Job, p payload, r *result, workspace, parent string) error {
	p.Result = r
	out, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if _, err := s.App.DB().NewQuery("UPDATE jobs SET payload = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": string(out), "id": job.ID}).Execute(); err != nil {
		return fmt.Errorf("store the result of job %s: %w", job.ID, err)
	}
	realtime.NotifyFolders(s.App, workspace, parent)
	return nil
}

// friendly turns an API error into a plain error carrying only its message, which is what the toast shows.
func friendly(err error) error {
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) {
		return errors.New(apiErr.Message)
	}
	return err
}

// --- extract ----------------------------------------------------------------------------------------------------

// source is the zip file to extract.
type source struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Name      string `db:"name"`
	Type      string `db:"type"`
	Deleted   string `db:"deleted"`
	SHA       string `db:"sha"`
	Mime      string `db:"mime"`
}

func (s *Service) loadSource(id string) (*source, error) {
	var src source
	err := s.App.DB().NewQuery(`SELECT i.id, i.workspace, i.parent, i.name, i.type, i.deleted, b.sha256 AS sha, COALESCE(v.mime, '') AS mime
		FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).Bind(dbx.Params{"id": id}).One(&src)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	if err != nil {
		return nil, fmt.Errorf("load file %s: %w", id, err)
	}
	if src.Deleted != "" || src.Type != types.TypeFile {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	return &src, nil
}

// isZip says whether the file is offered "Extract here".
func isZip(name, mime string) bool {
	lower := strings.ToLower(name)
	return strings.HasSuffix(lower, ".zip") || mime == "application/zip" || mime == "application/x-zip-compressed"
}

// readerAt serves the zip reader from a seekable blob, one seek per read.
type readerAt struct {
	mu sync.Mutex
	rs io.ReadSeeker
}

func (r *readerAt) ReadAt(p []byte, off int64) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, err := r.rs.Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	return io.ReadFull(r.rs, p)
}

// openZip opens the blob as a zip and checks it against the limits.
func (s *Service) openZip(sha string) (*zip.Reader, []Entry, io.Closer, error) {
	rs, size, err := s.Store.OpenSeeker(sha)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("open the archive: %w", err)
	}
	zr, err := zip.NewReader(&readerAt{rs: rs}, size)
	if err != nil {
		rs.Close()
		return nil, nil, nil, errors.New("This file is not a zip archive")
	}
	entries, err := Plan(zr, size, s.Limits)
	if err != nil {
		rs.Close()
		return nil, nil, nil, err
	}
	return zr, entries, rs, nil
}

func (s *Service) extract(e *core.RequestEvent) error {
	src, err := s.loadSource(e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, src.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if !isZip(src.Name, src.Mime) {
		return e.BadRequestError("Only zip archives can be extracted", nil)
	}
	// The limits are checked now so a bad archive is refused on the spot; the job checks again before it unpacks.
	_, entries, closer, err := s.openZip(src.SHA)
	if err != nil {
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) {
			return err
		}
		return e.BadRequestError(err.Error(), nil)
	}
	closer.Close()
	id, err := s.start(e.Request.Context(), ExtractJob, src.Workspace, payload{Item: src.ID, Actor: e.Auth.Id, Total: len(entries)})
	if err != nil {
		return e.InternalServerError("Failed to start the extraction", err)
	}
	return e.JSON(http.StatusAccepted, map[string]any{"job": id, "total": len(entries)})
}

// folderNameFor is the folder an archive unpacks into: the archive's name without ".zip".
func folderNameFor(name string) string {
	base := strings.TrimSpace(name)
	if strings.HasSuffix(strings.ToLower(base), ".zip") {
		base = strings.TrimSpace(base[:len(base)-len(".zip")])
	}
	if base == "" {
		return "Extracted"
	}
	return base
}

func (s *Service) runExtract(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var p payload
	if err := json.Unmarshal([]byte(job.Payload), &p); err != nil {
		return fmt.Errorf("read the payload of extract job %s: %w", job.ID, err)
	}
	src, err := s.loadSource(p.Item)
	if err != nil {
		return friendly(err)
	}
	_, entries, closer, err := s.openZip(src.SHA)
	if err != nil {
		return err
	}
	defer closer.Close()
	total := len(entries)
	m.SetProgress(job.ID, 0, total)

	var folder string
	err = s.App.RunInTransaction(func(tx core.App) (err error) {
		folder, _, err = items.CreateFolder(tx, p.Actor, src.Workspace, src.Parent, folderNameFor(src.Name))
		return err
	})
	if err != nil {
		return friendly(err)
	}
	dirs, err := s.ensureDirs(folder, p.Actor, src.Workspace, entries)
	if err != nil {
		return friendly(err)
	}

	res := &result{Items: []string{folder}, Name: folderNameFor(src.Name)}
	budget := s.Limits.MaxBytes
	for i, entry := range entries {
		m.SetProgress(job.ID, i, total)
		if entry.Dir {
			continue
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		stored, err := s.storeEntry(ctx, entry, dirs[path.Dir(entry.Path)], src.Workspace, p.Actor, &budget)
		if err != nil {
			return err
		}
		if stored {
			res.Files++
		} else {
			res.Skipped++
		}
	}
	m.SetProgress(job.ID, total, total)
	if res.Files == 0 && res.Skipped > 0 {
		return errors.New("None of the files in this archive could be stored")
	}
	return s.finish(job, p, res, src.Workspace, src.Parent)
}

// ensureDirs creates every folder the entries need below the destination and maps each directory path to its id
// ("." is the destination itself).
func (s *Service) ensureDirs(root, actor, workspace string, entries []Entry) (map[string]string, error) {
	seen := map[string]bool{}
	var paths []string
	for _, e := range entries {
		dir := e.Path
		if !e.Dir {
			dir = path.Dir(e.Path)
		}
		if dir != "." && !seen[dir] {
			seen[dir] = true
			paths = append(paths, dir)
		}
	}
	dirs := map[string]string{".": root}
	for start := 0; start < len(paths); start += items.MaxEnsurePaths {
		chunk := paths[start:min(start+items.MaxEnsurePaths, len(paths))]
		var made map[string]string
		err := s.App.RunInTransaction(func(tx core.App) (err error) {
			made, err = items.EnsureFolders(tx, actor, workspace, root, chunk)
			return err
		})
		if err != nil {
			return nil, err
		}
		for k, v := range made {
			dirs[k] = v
		}
	}
	return dirs, nil
}

// storeEntry copies one file out of the archive into the drive. It reports false for a file that cannot be stored
// (an invalid name, no room left); the budget is the uncompressed bytes still allowed, enforced on the bytes
// actually read, not on the header.
func (s *Service) storeEntry(ctx context.Context, entry Entry, parent, workspace, actor string, budget *int64) (bool, error) {
	rc, err := entry.File.Open()
	if err != nil {
		return false, fmt.Errorf("open %s: %w", entry.Path, err)
	}
	defer rc.Close()
	f, err := s.tempFile("extract-*")
	if err != nil {
		return false, err
	}
	staged := f.Name()
	defer os.Remove(staged)
	n, err := io.Copy(f, io.LimitReader(rc, *budget+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return false, fmt.Errorf("unpack %s: %w", entry.Path, err)
	}
	if n > *budget {
		return false, ErrTooLarge
	}
	*budget -= n
	if err := s.Uploads.CheckQuota(workspace, n); err != nil {
		return false, friendly(err)
	}
	res, err := s.Uploads.Complete(ctx, uploads.Input{Workspace: workspace, Parent: parent, Name: path.Base(entry.Path), Conflict: uploads.Suffix, Actor: actor, Path: staged,
		Modified: entryModified(entry.File.Modified)})
	if err != nil {
		return false, fmt.Errorf("store %s: %w", entry.Path, err)
	}
	return res.Status != uploads.Failed, nil
}

// entryModified is the wall clock of an entry's modified time, labelled UTC like every capture date without an offset.
// A zip stores the packing computer's clock; an entry without a date reads as the start of 1980 and gives none.
func entryModified(m time.Time) time.Time {
	if m.Year() <= 1980 {
		return time.Time{}
	}
	wall := time.Date(m.Year(), m.Month(), m.Day(), m.Hour(), m.Minute(), m.Second(), 0, time.UTC)
	return uploads.ParseModified(strconv.FormatInt(wall.UnixMilli(), 10), time.Now())
}
