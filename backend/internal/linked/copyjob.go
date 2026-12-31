// @file copyjob.go
// @description Copy into Drive: a job that copies a file or folder of a linked folder into the person's Drive as ordinary files, resumable and deduplicated by hash.
// Used by: routes.go (POST .../copy), service.go (registration).
//
// The job walks the source in a fixed order and, for each file, either skips it (the Drive already holds a file of that
// name with the same bytes) or stores it through the upload service, which deduplicates blobs by hash. A restart
// re-queues a running job, so the handler is written to be run again: what an earlier run copied is found by name and
// hash and skipped, which also makes a re-run after an interruption copy nothing twice. Symlinks to directories are not
// entered (no loops, nothing outside the folder); symlinks to files inside the folder are copied as the file.
package linked

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/uploads"
)

// CopyJob is the job type of Copy into Drive.
const CopyJob = "linked_copy"

// CopyPayload is the job's input and, once finished, its result.
type CopyPayload struct {
	Actor  string `json:"actor"`
	Folder string `json:"folder"`
	// Path is the file or folder to copy, relative to the linked folder.
	Path string `json:"path"`
	// Parent is the Drive folder the file goes into, or for a folder the new folder that holds its contents.
	Parent string `json:"parent"`
	IsDir  bool   `json:"isDir"`
	Total  int    `json:"total"`
	Result *struct {
		Copied  int      `json:"copied"`
		Skipped int      `json:"skipped"`
		Failed  []Failed `json:"failed"`
	} `json:"result,omitempty"`
}

// Failed is a file that could not be copied, and why.
type Failed struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

// StartCopy checks the source, makes the destination folder for a directory and queues the job; it returns the job id.
func (s *Service) StartCopy(ctx context.Context, f Folder, workspace, actor, rel, parent string) (string, error) {
	real, err := Resolve(f.Root, rel)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s is neither a file nor a folder: %w", rel, os.ErrNotExist)
	}
	parent, err = items.ResolveParent(s.App, workspace, parent)
	if err != nil {
		return "", err
	}
	p := CopyPayload{Actor: actor, Folder: f.Name, Path: strings.Trim(rel, "/"), Parent: parent, IsDir: info.IsDir()}
	if info.IsDir() {
		name := path.Base(p.Path)
		if p.Path == "" {
			name = f.Name
		}
		// A new folder, never a merge into an existing one: a re-run of this job finds its own files inside it.
		id, _, err := items.CreateFolder(s.App, actor, workspace, parent, name)
		if err != nil {
			return "", err
		}
		p.Parent = id
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	id := core.GenerateDefaultRandomId()
	if _, err := s.Jobs.EnqueueSpec(ctx, jobs.Spec{ID: id, Type: CopyJob, Target: id, Workspace: workspace, Payload: string(raw)}); err != nil {
		return "", err
	}
	return id, nil
}

type source struct {
	real string // resolved path of the file
	dir  string // slash-separated directory below the copy root ("" for the root itself)
	name string
}

func (s *Service) runCopy(ctx context.Context, job jobs.Job) error {
	var p CopyPayload
	if err := json.Unmarshal([]byte(job.Payload), &p); err != nil {
		return fmt.Errorf("read the payload of copy job %s: %w", job.ID, err)
	}
	if p.Result != nil {
		return nil // finished before a restart interrupted the bookkeeping
	}
	f, ok := Find(s.Folders, p.Folder)
	if !ok {
		return fmt.Errorf("linked folder %q is not configured any more", p.Folder)
	}
	if ok, err := Allowed(s.App, p.Actor, job.Workspace, f.Name); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("%s may not see linked folder %q any more", p.Actor, f.Name)
	}
	files, err := collect(f, p)
	if err != nil {
		return err
	}
	s.Jobs.SetProgress(job.ID, 0, len(files))

	res := struct {
		Copied  int      `json:"copied"`
		Skipped int      `json:"skipped"`
		Failed  []Failed `json:"failed"`
	}{Failed: []Failed{}}
	dirs := map[string]string{"": p.Parent}
	for i, src := range files {
		if err := ctx.Err(); err != nil {
			return err
		}
		parent, ok := dirs[src.dir]
		if !ok {
			made, err := items.EnsureFolders(s.App, p.Actor, job.Workspace, p.Parent, []string{src.dir})
			if err != nil {
				res.Failed = append(res.Failed, Failed{Path: path.Join(src.dir, src.name), Reason: err.Error()})
				continue
			}
			parent = made[src.dir]
			dirs[src.dir] = parent
		}
		status, reason, err := s.copyOne(ctx, job.Workspace, p.Actor, parent, src)
		switch {
		case err != nil:
			return fmt.Errorf("copy %s: %w", src.name, err)
		case status == uploads.Skipped:
			res.Skipped++
		case status == uploads.Failed:
			res.Failed = append(res.Failed, Failed{Path: path.Join(src.dir, src.name), Reason: reason})
		default:
			res.Copied++
		}
		s.Jobs.SetProgress(job.ID, i+1, len(files))
		if s.afterFile != nil {
			if err := s.afterFile(i + 1); err != nil {
				return err
			}
		}
	}
	p.Total = len(files)
	p.Result = &res
	out, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if _, err := s.App.DB().NewQuery("UPDATE jobs SET payload = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": string(out), "id": job.ID}).Execute(); err != nil {
		return fmt.Errorf("store the result of copy job %s: %w", job.ID, err)
	}
	if len(res.Failed) > 0 {
		log.Printf("[linked] copy %s: %d of %d files could not be copied", job.ID, len(res.Failed), len(files))
	}
	return nil
}

// collect lists the files to copy, in path order.
func collect(f Folder, p CopyPayload) ([]source, error) {
	real, err := Resolve(f.Root, p.Path)
	if err != nil {
		return nil, err
	}
	if !p.IsDir {
		return []source{{real: real, name: filepath.Base(real)}}, nil
	}
	realRoot, err := filepath.EvalSymlinks(f.Root)
	if err != nil {
		return nil, err
	}
	var out []source
	err = filepath.WalkDir(real, func(pth string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		target := pth
		if d.Type()&os.ModeSymlink != 0 {
			t, err := contain(realRoot, pth)
			if err != nil {
				return nil
			}
			info, err := os.Stat(t)
			if err != nil || !info.Mode().IsRegular() {
				return nil
			}
			target = t
		} else if !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(real, pth)
		if err != nil {
			return nil
		}
		dir := filepath.ToSlash(filepath.Dir(rel))
		if dir == "." {
			dir = ""
		}
		out = append(out, source{real: target, dir: dir, name: d.Name()})
		return nil
	})
	return out, err
}

// copyOne stores one file in the Drive folder unless the folder already holds the same bytes under that name.
func (s *Service) copyOne(ctx context.Context, workspace, actor, parent string, src source) (uploads.Status, string, error) {
	conflict := uploads.Suffix
	if existing, err := items.FindByName(s.App, workspace, parent, src.name); err != nil {
		return "", "", err
	} else if existing != nil {
		same, err := s.sameBytes(existing.ID, src.real)
		if err != nil {
			return "", "", err
		}
		if same {
			return uploads.Skipped, "", nil
		}
	}
	var modified time.Time // a photo without a date of its own keeps the day of the file on disk
	if info, err := os.Stat(src.real); err == nil {
		modified = uploads.ParseModified(strconv.FormatInt(info.ModTime().UnixMilli(), 10), time.Now())
	}
	res, err := s.Uploads.Complete(ctx, uploads.Input{
		Workspace: workspace, Parent: parent, Name: src.name, Conflict: conflict, Actor: actor, Path: src.real,
		// A .dpage on a server disk is a file, not a document to import.
		Plain:    true,
		Modified: modified,
	})
	if err != nil {
		return "", "", err
	}
	return res.Status, res.Error, nil
}

// sameBytes reports whether the Drive item is a file whose current version has the hash of the source file.
func (s *Service) sameBytes(itemID, realPath string) (bool, error) {
	var have string
	err := s.App.DB().NewQuery(`SELECT b.sha256 FROM items i
		JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob
		WHERE i.id = {:id} AND i.type = 'file'`).Bind(dbx.Params{"id": itemID}).Row(&have)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read the hash of %s: %w", itemID, err)
	}
	f, err := os.Open(realPath)
	if err != nil {
		return false, err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return false, fmt.Errorf("hash %s: %w", filepath.Base(realPath), err)
	}
	return hex.EncodeToString(h.Sum(nil)) == have, nil
}
