// @file service.go
// @description The pack service: which manifests exist, what is installed (table `packs`, files under pb_data/packs/<name>/<version>/), and the `pack-download` job that fetches or copies the files, verifies each SHA-256, runs the pack's processor and installs the directory in one rename.
// Used by: routes.go, internal/server (wiring), internal/places (reads installed packs).
//
// A pack is never half installed: files go to a hidden directory next to the final one and the directory is renamed
// when every file matched its pinned digest. A mismatch deletes the download and fails the install for good (no retry).
// DRIFT_PACKS_DIR is for servers that cannot reach the internet: files placed there (<dir>/<name>/<version>/<file> or
// <dir>/<file>) are copied and verified exactly like a download. DRIFT_PACKS_URL moves the base of every download to a mirror.
package packs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// JobType is the job that installs a pack; its target is the pack name and its payload the Options.
const JobType = "pack-download"

// Processor turns the downloaded files of a pack into what the code reads, inside dir, before the pack is installed.
type Processor func(ctx context.Context, dir string, m Manifest, o Options) error

// Service owns the manifests and the installed state of one app.
type Service struct {
	App core.App
	// Root is where packs are installed (pb_data/packs).
	Root string
	// OfflineDir is DRIFT_PACKS_DIR ("" when unset), BaseURL is DRIFT_PACKS_URL.
	OfflineDir string
	BaseURL    string
	// Client fetches the files; tests point it at a local server.
	Client *http.Client
	// Changed is called after a pack was installed or removed (the place table reloads).
	Changed func(name string)

	mu         sync.Mutex
	manifests  map[string]Manifest
	processors map[string]Processor
	checks     map[string]Check
}

// Check validates the content of an unpinned file after its download (parse it, check the format and plausible row
// counts). A pack with an unpinned file must register one, or its install fails.
type Check func(f File, path string) error

// permanent marks a failure a retry cannot fix (a digest mismatch, a missing offline file).
type permanent struct{ error }

func (p permanent) Unwrap() error { return p.error }

// New creates the service for the app. Root defaults to <data dir>/packs.
func New(app core.App, root, offlineDir, baseURL string) *Service {
	if root == "" {
		root = filepath.Join(app.DataDir(), "packs")
	}
	s := &Service{
		App: app, Root: root, OfflineDir: offlineDir, BaseURL: strings.TrimRight(baseURL, "/"),
		Client:    &http.Client{Timeout: 0}, // large files: the context bounds the job, not a client timeout
		manifests: map[string]Manifest{}, processors: map[string]Processor{}, checks: map[string]Check{},
	}
	app.Store().Set(storeKey, s)
	return s
}

const storeKey = "drift.packs"

// Get returns the service created for the app, or nil.
func Get(app core.App) *Service {
	s, _ := app.Store().Get(storeKey).(*Service)
	return s
}

// Register adds a manifest and, optionally, the processor of its files.
func (s *Service) Register(m Manifest, p Processor) error {
	if err := m.Validate(); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.manifests[m.Name] = m
	if p != nil {
		s.processors[m.Name] = p
	}
	return nil
}

// SetCheck registers the content check of a pack's unpinned files.
func (s *Service) SetCheck(name string, c Check) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.checks[name] = c
}

// Manifest returns the registered manifest of a pack.
func (s *Service) Manifest(name string) (Manifest, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m, ok := s.manifests[name]
	return m, ok
}

func (s *Service) names() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, 0, len(s.manifests))
	for n := range s.manifests {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

// RegisterJob adds the download handler to the job manager (low priority, one at a time: they are large).
func (s *Service) RegisterJob(m *jobs.Manager) {
	m.Register(JobType, s.run, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -10})
}

// Dir returns the install directory of a pack and its options when it is installed.
func (s *Service) Dir(name string) (dir string, opts Options, ok bool) {
	st, err := s.row(name)
	if err != nil || st.State != "installed" {
		return "", Options{}, false
	}
	dir = filepath.Join(s.Root, name, st.Version)
	if _, err := os.Stat(filepath.Join(dir, "pack.json")); err != nil {
		return "", Options{}, false
	}
	_ = json.Unmarshal([]byte(st.Options), &opts)
	return dir, opts, true
}

type row struct {
	Name        string `db:"name"`
	Version     string `db:"version"`
	State       string `db:"state"`
	Options     string `db:"options"`
	Bytes       int64  `db:"bytes"`
	Error       string `db:"error"`
	Job         string `db:"job"`
	InstalledAt string `db:"installedAt"`
	Digests     string `db:"digests"`
}

func (s *Service) row(name string) (row, error) {
	var r row
	err := s.App.DB().NewQuery(`SELECT name, version, state, options, bytes, error, job, installedAt, digests FROM packs WHERE name = {:n}`).
		Bind(dbx.Params{"n": name}).One(&r)
	return r, err
}

func (s *Service) setRow(name string, set dbx.Params) error {
	cols := []string{"name"}
	vals := []string{"{:name}"}
	updates := []string{}
	set["name"] = name
	set["updated"] = time.Now().UTC().Format("2006-01-02 15:04:05.000Z")
	for k := range set {
		if k == "name" {
			continue
		}
		cols = append(cols, k)
		vals = append(vals, "{:"+k+"}")
		updates = append(updates, k+" = excluded."+k)
	}
	q := "INSERT INTO packs (" + strings.Join(cols, ", ") + ") VALUES (" + strings.Join(vals, ", ") + ") ON CONFLICT(name) DO UPDATE SET " + strings.Join(updates, ", ")
	_, err := s.App.DB().NewQuery(q).Bind(set).Execute()
	if err != nil {
		return fmt.Errorf("store state of pack %s: %w", name, err)
	}
	return nil
}

// Info is the state of a pack as the API shows it.
type Info struct {
	Manifest
	// State is "available", "installing", "installed" or "failed".
	State       string   `json:"state"`
	Installed   string   `json:"installedVersion,omitempty"`
	InstalledAt string   `json:"installedAt,omitempty"`
	Options     Options  `json:"options"`
	Error       string   `json:"error,omitempty"`
	Bytes       int64    `json:"bytes"`
	Done        int64    `json:"done"`
	Total       int64    `json:"total"`
	Offline     []string `json:"offlineFiles,omitempty"`
	// Digests is the SHA-256 computed for each installed file (name to hex).
	Digests map[string]string `json:"digests,omitempty"`
}

// Status lists every registered pack with its state.
func (s *Service) Status() []Info {
	var out []Info
	for _, n := range s.names() {
		if info, ok := s.Info(n); ok {
			out = append(out, info)
		}
	}
	return out
}

// Info is the state of one pack.
func (s *Service) Info(name string) (Info, bool) {
	m, ok := s.Manifest(name)
	if !ok {
		return Info{}, false
	}
	info := Info{Manifest: m, State: "available"}
	if r, err := s.row(name); err == nil {
		info.State, info.Error, info.Bytes = r.State, r.Error, r.Bytes
		_ = json.Unmarshal([]byte(r.Options), &info.Options)
		if r.State == "installed" {
			if _, _, ok := s.Dir(name); !ok {
				info.State, info.Bytes = "available", 0 // the files are gone
			} else {
				info.Installed, info.InstalledAt = r.Version, r.InstalledAt
				_ = json.Unmarshal([]byte(r.Digests), &info.Digests)
			}
		}
		if r.State == "installing" {
			if mgr := jobs.Get(s.App); mgr != nil {
				if p, ok := mgr.ProgressOf(r.Job); ok {
					info.Done, info.Total = int64(p.Done), int64(p.Total)
				}
			}
		}
	}
	for _, f := range m.Files {
		if s.offlinePath(m, f) != "" {
			info.Offline = append(info.Offline, f.Name)
		}
	}
	return info, true
}

// offlinePath is the file in DRIFT_PACKS_DIR for a pack file, or "".
func (s *Service) offlinePath(m Manifest, f File) string {
	if s.OfflineDir == "" {
		return ""
	}
	for _, p := range []string{filepath.Join(s.OfflineDir, m.Name, m.Version, f.Name), filepath.Join(s.OfflineDir, f.Name)} {
		if st, err := os.Stat(p); err == nil && st.Mode().IsRegular() {
			return p
		}
	}
	return ""
}

// Enqueue starts the install of a pack. It returns errBusy when one is already running.
func (s *Service) Enqueue(ctx context.Context, name string, o Options) error {
	m, ok := s.Manifest(name)
	if !ok {
		return ErrUnknown
	}
	o = o.Clean()
	if r, err := s.row(name); err == nil && r.State == "installing" {
		return ErrBusy
	}
	mgr := jobs.Get(s.App)
	if mgr == nil {
		return errors.New("the job queue is not running")
	}
	payload, _ := json.Marshal(o)
	id := core.GenerateDefaultRandomId()
	if err := s.setRow(name, dbx.Params{"version": m.Version, "state": "installing", "options": string(payload), "error": "", "job": id}); err != nil {
		return err
	}
	created, err := mgr.EnqueueSpec(ctx, jobs.Spec{ID: id, Type: JobType, Target: name, Payload: string(payload)})
	if err != nil {
		return err
	}
	if !created {
		return ErrBusy
	}
	return nil
}

// Errors the routes map to status codes.
var (
	ErrUnknown = errors.New("unknown pack")
	ErrBusy    = errors.New("the pack is being installed")
)

// Remove deletes an installed pack and its row.
func (s *Service) Remove(name string) error {
	if _, ok := s.Manifest(name); !ok {
		return ErrUnknown
	}
	if r, err := s.row(name); err == nil && r.State == "installing" {
		return ErrBusy
	}
	if err := os.RemoveAll(filepath.Join(s.Root, name)); err != nil {
		return fmt.Errorf("remove pack %s: %w", name, err)
	}
	if _, err := s.App.DB().NewQuery(`DELETE FROM packs WHERE name = {:n}`).Bind(dbx.Params{"n": name}).Execute(); err != nil {
		return fmt.Errorf("forget pack %s: %w", name, err)
	}
	if s.Changed != nil {
		s.Changed(name)
	}
	return nil
}

// Forget deletes the files and row of a pack this Drift no longer knows (the face models, which are
// Compass's): a no-op when there is none.
func (s *Service) Forget(name string) error {
	if _, ok := s.Manifest(name); ok || name == "" || strings.ContainsAny(name, `/\.`) {
		return ErrUnknown
	}
	if err := os.RemoveAll(filepath.Join(s.Root, name)); err != nil {
		return fmt.Errorf("remove old pack %s: %w", name, err)
	}
	if _, err := s.App.DB().NewQuery(`DELETE FROM packs WHERE name = {:n}`).Bind(dbx.Params{"n": name}).Execute(); err != nil {
		return fmt.Errorf("forget old pack %s: %w", name, err)
	}
	return nil
}

// run is the job handler.
func (s *Service) run(ctx context.Context, job jobs.Job) error {
	err := s.install(ctx, job)
	if err == nil {
		return nil
	}
	var perm permanent
	last := job.Attempt >= 3
	if errors.As(err, &perm) || last {
		_ = s.setRow(job.Target, dbx.Params{"state": "failed", "error": err.Error()})
		if errors.As(err, &perm) {
			return nil // no retry: the files will not change by themselves
		}
		return err
	}
	_ = s.setRow(job.Target, dbx.Params{"error": err.Error()})
	return err
}

func (s *Service) install(ctx context.Context, job jobs.Job) error {
	m, ok := s.Manifest(job.Target)
	if !ok {
		return permanent{ErrUnknown}
	}
	var o Options
	_ = json.Unmarshal([]byte(job.Payload), &o)
	o = o.Clean()
	files, total := m.Selected(o)

	base := filepath.Join(s.Root, m.Name)
	tmp := filepath.Join(base, ".installing-"+m.Version)
	if err := os.RemoveAll(tmp); err != nil {
		return err
	}
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return fmt.Errorf("create %s: %w", tmp, err)
	}
	defer os.RemoveAll(tmp)

	mgr := jobs.Get(s.App)
	var done int64
	report := func(n int64) {
		done += n
		if mgr != nil {
			mgr.SetProgress(job.ID, int(done), int(total))
		}
	}
	report(0)
	s.mu.Lock()
	proc, check := s.processors[m.Name], s.checks[m.Name]
	s.mu.Unlock()
	digests := map[string]string{}
	for _, f := range files {
		if err := ctx.Err(); err != nil {
			return err
		}
		path := filepath.Join(tmp, f.Name)
		sum, err := s.fetch(ctx, m, f, path, report)
		if err != nil {
			return err
		}
		digests[f.Name] = sum
		if f.Unpinned {
			if check == nil {
				return permanent{fmt.Errorf("%s is unpinned upstream data and the pack has no content check", f.Name)}
			}
			if err := check(f, path); err != nil {
				_ = os.Remove(path)
				return permanent{fmt.Errorf("%s failed validation: %w", f.Name, err)}
			}
		}
	}
	digestJSON, _ := json.Marshal(digests)
	if proc != nil {
		if err := proc(ctx, tmp, m, o); err != nil {
			return fmt.Errorf("process pack %s: %w", m.Name, err)
		}
	}
	var kept int64
	for _, f := range files {
		if f.Transient {
			_ = os.Remove(filepath.Join(tmp, f.Name))
		}
	}
	_ = filepath.WalkDir(tmp, func(_ string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if info, e := d.Info(); e == nil {
				kept += info.Size()
			}
		}
		return nil
	})
	meta, _ := json.Marshal(map[string]any{"manifest": m, "options": o, "installedAt": time.Now().UTC().Format(time.RFC3339)})
	if err := os.WriteFile(filepath.Join(tmp, "pack.json"), meta, 0o644); err != nil {
		return err
	}
	final := filepath.Join(base, m.Version)
	if err := os.RemoveAll(final); err != nil {
		return err
	}
	if err := os.Rename(tmp, final); err != nil {
		return fmt.Errorf("install pack %s: %w", m.Name, err)
	}
	if entries, err := os.ReadDir(base); err == nil { // older versions
		for _, e := range entries {
			if e.IsDir() && e.Name() != m.Version && !strings.HasPrefix(e.Name(), ".") {
				_ = os.RemoveAll(filepath.Join(base, e.Name()))
			}
		}
	}
	payload, _ := json.Marshal(o)
	if err := s.setRow(m.Name, dbx.Params{"version": m.Version, "state": "installed", "options": string(payload), "bytes": kept, "error": "", "digests": string(digestJSON),
		"installedAt": time.Now().UTC().Format("2006-01-02 15:04:05.000Z")}); err != nil {
		return err
	}
	if s.Changed != nil {
		s.Changed(m.Name)
	}
	return nil
}

// fetch puts one file at dst: copied from DRIFT_PACKS_DIR when it is there, downloaded otherwise, and verified either way.
// It returns the SHA-256 of the bytes.
func (s *Service) fetch(ctx context.Context, m Manifest, f File, dst string, report func(int64)) (string, error) {
	var src io.ReadCloser
	if p := s.offlinePath(m, f); p != "" {
		fh, err := os.Open(p)
		if err != nil {
			return "", fmt.Errorf("open %s: %w", p, err)
		}
		src = fh
	} else {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, m.FileURL(f, s.BaseURL), nil)
		if err != nil {
			return "", permanent{fmt.Errorf("file %s: %w", f.Name, err)}
		}
		req.Header.Set("User-Agent", "Drift-packs")
		resp, err := s.Client.Do(req)
		if err != nil {
			return "", fmt.Errorf("download %s: %w", f.Name, err)
		}
		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			return "", fmt.Errorf("download %s: the server answered %d", f.Name, resp.StatusCode)
		}
		src = resp.Body
	}
	defer src.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return "", fmt.Errorf("create %s: %w", dst, err)
	}
	h := sha256.New()
	// One byte past the limit tells "too big" from "exactly right".
	limit := f.Size
	if f.Unpinned {
		limit = f.MaxSize
	}
	n, err := io.Copy(io.MultiWriter(out, h, countWriter(report)), io.LimitReader(src, limit+1))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", fmt.Errorf("write %s: %w", f.Name, err)
	}
	got := hex.EncodeToString(h.Sum(nil))
	if f.Unpinned {
		if n < f.MinSize || n > f.MaxSize {
			_ = os.Remove(dst)
			return "", permanent{fmt.Errorf("%s has %d bytes (or more), expected between %d and %d", f.Name, n, f.MinSize, f.MaxSize)}
		}
		return got, nil
	}
	if n != f.Size {
		_ = os.Remove(dst)
		return "", permanent{fmt.Errorf("%s has %d bytes (or more), the manifest says %d", f.Name, n, f.Size)}
	}
	if got != f.SHA256 {
		_ = os.Remove(dst)
		return "", permanent{fmt.Errorf("%s does not match its pinned SHA-256 (got %s)", f.Name, got)}
	}
	return got, nil
}

type countWriter func(int64)

func (c countWriter) Write(p []byte) (int, error) { c(int64(len(p))); return len(p), nil }
