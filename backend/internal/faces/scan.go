// @file scan.go
// @description Finding the faces of photos. Step is the analyze job's `faces` step for one photo (run right after its thumbnail when the gate is open); the `faces` job is the per-workspace scan that walks every photo not yet analysed, newest first, inside the gate (on, not paused, at night when "Only at night" is set). Both call scanItem: send the 768 px variant to Compass, replace the photo's detected faces, keep the user's answers, and assign each new face to a named person or the review queue. Without Compass nothing is analysed and nothing breaks; a Compass that is busy or gone ends the scan (or, for the faces step, queues it), which tries again a few minutes later. A photo Compass cannot handle, or one whose scan fails here, is recorded in `ai_failures` and passed over; after three failures at the same version (or one rejection) the scan leaves it alone until it changes.
// Used by: internal/server (Step through the analyze job's Faces hook), service.go (the job handler).
package faces

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"io"
	"log"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/gen2brain/webp"

	"drift/internal/blobs"
	"drift/internal/compass"
	"drift/internal/jobs"
)

// ScanVersion is the version of the faces step; raising it makes the scan analyse every photo again.
const ScanVersion = 1

// scanSlice is how long one run of the scan job works before it queues its continuation, so other jobs get a turn.
const scanSlice = 2 * time.Minute

// retryAfter is how long a scan waits after Compass was busy or unreachable.
const retryAfter = 5 * time.Minute

// carryThreshold keeps a confirmed person on a face found again after the photo changed (an edit, a new version).
const carryThreshold = 0.75

// Step is the faces step of the analyze job for one photo. It never fails the analyze job: an error is logged, and
// when Compass was busy or unreachable the workspace's scan is queued for a few minutes later, so the photo is not
// left until the next start or night.
func (s *Service) Step(ctx context.Context, workspace, item string) error {
	set, err := LoadSettings(s.App, workspace)
	if err != nil || !set.Enabled {
		return err
	}
	if g := set.gate(s.Now()); !g.Open {
		if !g.Next.IsZero() {
			return s.enqueue(JobScan, workspace, g.Next, "")
		}
		return nil
	}
	a := s.analyzer()
	if a == nil {
		return nil
	}
	n, err := s.scanItem(ctx, a, workspace, item)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		log.Printf("[faces] scan %s: %v", item, err)
		if compass.Retry(err) {
			return s.enqueue(JobScan, workspace, s.Now().Add(retryAfter), "")
		}
	}
	if n > 0 {
		// New faces are grouped shortly after, not at night; the pending job is unique, so a batch of uploads groups once.
		if err := s.enqueue(JobCluster, workspace, s.Now().Add(ClusterSettle), ""); err != nil {
			log.Printf("[faces] queue grouping of %s: %v", workspace, err)
		}
	}
	return nil
}

// ensureScan queues the workspace's scan now; the job itself waits for the gate.
func (s *Service) ensureScan(workspace string) error {
	return s.startScanNow(workspace, false)
}

type scanCursor struct {
	// Force ignores "Only at night" for this run ("Analyse now"); it is kept across the run's continuations.
	Force bool   `json:"force,omitempty"`
	Key   string `json:"key"`
	ID    string `json:"id"`
}

// photosCondition is the media index's condition (idx_items_media_local) narrowed to photos.
const photosCondition = `workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND mime LIKE 'image/%' AND hidden = 0`

// ScanWorkspace runs the scan of a workspace now, in the caller's goroutine (tests; the job runs it otherwise).
func (s *Service) ScanWorkspace(ctx context.Context, workspace string) error {
	return s.runScan(ctx, jobs.Job{Type: JobScan, Target: workspace})
}

// runScan is the `faces` job: it walks the workspace's photos that have no current scan, newest first.
func (s *Service) runScan(ctx context.Context, job jobs.Job) error {
	ws := job.Target
	var cur scanCursor
	_ = json.Unmarshal([]byte(job.Payload), &cur)
	requeue := func(at time.Time) error {
		b, _ := json.Marshal(cur)
		return s.enqueue(JobScan, ws, at, string(b))
	}
	a := s.analyzer()
	if a == nil {
		return nil // no Compass: it queues the scan again when it comes
	}
	started := s.Now()
	for {
		set, err := LoadSettings(s.App, ws)
		if err != nil {
			return err
		}
		if cur.Force {
			set.NightOnly = false
		}
		if g := set.gate(s.Now()); !g.Open {
			if !g.Next.IsZero() {
				cur.Force = false
				return requeue(g.Next)
			}
			return nil // off or paused: turning it on or resuming queues the scan
		}
		if ctx.Err() != nil || s.Now().Sub(started) > scanSlice {
			return requeue(time.Time{})
		}
		var batch []struct {
			ID  string `db:"id"`
			Key string `db:"takenLocal"`
		}
		where := photosCondition + ` AND NOT EXISTS (SELECT 1 FROM face_scans s WHERE s.item = items.id AND s.version = items.currentVersion AND s.step = {:step})
			AND NOT ` + compass.FailedFor(compass.TaskFaces, "items.currentVersion", "''")
		params := dbx.Params{"ws": ws, "step": ScanVersion}
		if cur.ID != "" {
			where += " AND (takenLocal, id) < ({:key}, {:id})"
			params["key"], params["id"] = cur.Key, cur.ID
		}
		if err := s.App.DB().NewQuery("SELECT id, takenLocal FROM items WHERE " + where + " ORDER BY takenLocal DESC, id DESC LIMIT 20").
			Bind(params).All(&batch); err != nil {
			return fmt.Errorf("list photos to scan: %w", err)
		}
		if len(batch) == 0 {
			if set.NewFaces > 0 { // the scan is done: group what it found now rather than at night
				return s.enqueue(JobCluster, ws, time.Time{}, "")
			}
			return nil
		}
		for _, p := range batch {
			if _, err := s.scanItem(ctx, a, ws, p.ID); err != nil {
				if ctx.Err() != nil {
					return requeue(time.Time{})
				}
				if compass.Retry(err) {
					return requeue(s.Now().Add(retryAfter))
				}
				log.Printf("[faces] scan %s: %v", p.ID, err) // recorded by scanItem; the scan moves on
			}
			cur.Key, cur.ID = p.Key, p.ID
		}
		if s.Jobs != nil {
			var done, total int
			_ = s.App.DB().NewQuery(`SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": ws}).Row(&done)
			total = done + len(batch)
			s.Jobs.SetProgress(job.ID, done, total)
		}
	}
}

type photo struct {
	ID      string `db:"id"`
	Version string `db:"currentVersion"`
	Thumbs  string `db:"thumbs"`
	Mime    string `db:"mime"`
}

// scanItem analyses one photo unless its current version was already analysed. It reports how many faces it found. A
// failure of this photo (not of Compass as a whole) is recorded, so the scan passes over it once it failed for good.
func (s *Service) scanItem(ctx context.Context, a Analyzer, workspace, item string) (int, error) {
	var p photo
	n, err := s.scanPhoto(ctx, a, workspace, item, &p)
	if err != nil && p.ID != "" && ctx.Err() == nil && !compass.Retry(err) {
		if rerr := compass.RecordFailure(s.App, workspace, p.ID, compass.TaskFaces, p.Version, "", err); rerr != nil {
			log.Printf("[faces] %v", rerr)
		}
	}
	return n, err
}

func (s *Service) scanPhoto(ctx context.Context, a Analyzer, workspace, item string, out *photo) (int, error) {
	var p photo
	err := s.App.DB().NewQuery(`SELECT id, currentVersion, COALESCE(CAST(thumbs AS TEXT), '') AS thumbs, mime FROM items
		WHERE id = {:id} AND workspace = {:ws} AND type = 'file' AND deleted = ''`).Bind(dbx.Params{"id": item, "ws": workspace}).One(&p)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !strings.HasPrefix(p.Mime, "image/")) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	*out = p
	var done int
	_ = s.App.DB().NewQuery(`SELECT COUNT(*) FROM face_scans WHERE item = {:id} AND version = {:v} AND step = {:step}`).
		Bind(dbx.Params{"id": item, "v": p.Version, "step": ScanVersion}).Row(&done)
	if done > 0 {
		return 0, nil
	}
	img, err := s.variantBytes(ctx, p)
	if err != nil || img == nil {
		return 0, err // no variant yet: the thumbnail job queues the analyze job when it makes one
	}
	res, err := a.Analyze(ctx, img)
	if err != nil {
		return 0, err
	}
	found := res.Faces
	err = s.App.RunInTransaction(func(tx core.App) error { return s.storeScan(tx, workspace, p, found) })
	if err != nil {
		return 0, err
	}
	if len(res.ImageVector) > 0 && s.ImageVector != nil {
		s.ImageVector(workspace, p.ID, p.Version, res.ImageModel, res.ImageVector)
	}
	if len(found) > 0 {
		s.changed(workspace)
	}
	return len(found), nil
}

// variantSHA is the hash the item's m variant is stored under, or "".
func variantSHA(thumbs string) string {
	var t map[string]string
	_ = json.Unmarshal([]byte(thumbs), &t)
	if sha := t["m"]; blobs.SHAPattern.MatchString(sha) {
		return sha
	}
	return ""
}

// variantBytes reads the photo's 768 px WebP as stored; nil when it has none.
func (s *Service) variantBytes(ctx context.Context, p photo) ([]byte, error) {
	sha := variantSHA(p.Thumbs)
	if sha == "" || s.Store == nil {
		return nil, nil
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return nil, err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	r, err := fs.GetReader(blobs.VariantKey(sha, "m"))
	if err != nil {
		return nil, nil
	}
	defer r.Close()
	return io.ReadAll(io.LimitReader(r, 16<<20))
}

// variant decodes the photo's 768 px WebP (face crops); nil when it has none.
func (s *Service) variant(ctx context.Context, p photo) (image.Image, error) {
	sha := variantSHA(p.Thumbs)
	if sha == "" || s.Store == nil {
		return nil, nil
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return nil, err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	r, err := fs.GetReader(blobs.VariantKey(sha, "m"))
	if err != nil {
		return nil, nil
	}
	defer r.Close()
	img, err := webp.Decode(r)
	if err != nil {
		return nil, fmt.Errorf("decode the m variant of %s: %w", p.ID, err)
	}
	return img, nil
}

type centre struct {
	id  string
	dir Embedding
}

// namedCentres are the directions of the workspace's named, visible people.
func namedCentres(app core.App, workspace string) ([]centre, error) {
	var rows []struct {
		ID     string `db:"id"`
		Centre []byte `db:"centre"`
	}
	if err := app.DB().NewQuery(`SELECT id, centre FROM people WHERE workspace = {:ws} AND nameKey != '' AND hidden = 0`).
		Bind(dbx.Params{"ws": workspace}).All(&rows); err != nil {
		return nil, err
	}
	out := make([]centre, 0, len(rows))
	for _, r := range rows {
		c := DecodeCentre(r.Centre)
		if dir, ok := c.Unit(); ok {
			out = append(out, centre{r.ID, dir})
		}
	}
	return out, nil
}

// best is the closest centre that the face has not been rejected from.
func best(cs []centre, e *Embedding, rejected map[string]bool) (string, float32) {
	id, top := "", float32(-2)
	for i := range cs {
		if rejected[cs[i].id] {
			continue
		}
		if v := Cosine(&cs[i].dir, e); v > top {
			id, top = cs[i].id, v
		}
	}
	return id, top
}

// storeScan replaces the photo's detected faces with the new ones and records the scan.
func (s *Service) storeScan(tx core.App, workspace string, p photo, found []Found) error {
	old, err := facesOfItem(tx, workspace, p.ID)
	if err != nil {
		return err
	}
	type kept struct {
		person, by string
		emb        Embedding
		rejected   string
	}
	var answers []kept
	for _, f := range old {
		if f.Manual {
			continue // drawn by hand: it stays
		}
		if e, ok := f.embedding(); ok && (f.AssignedBy == ByUser || f.Rejected != "") {
			answers = append(answers, kept{f.Person, f.AssignedBy, e, f.Rejected})
		}
		if err := assign(tx, f, "", ""); err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery("DELETE FROM faces WHERE id = {:id}").Bind(dbx.Params{"id": f.ID}).Execute(); err != nil {
			return err
		}
	}
	centres, err := namedCentres(tx, workspace)
	if err != nil {
		return err
	}
	now := stamp(s.Now())
	for _, f := range found {
		lm, _ := json.Marshal(f.Landmarks)
		row := faceRow{ID: core.GenerateDefaultRandomId(), Workspace: workspace, Item: p.ID, X: f.X, Y: f.Y, W: f.W, H: f.H,
			Score: float64(f.Score), Quality: float64(f.Quality), Embedding: f.Embedding.Encode()}
		for _, k := range answers { // the same face seen again keeps what the user said about it
			if Cosine(&k.emb, &f.Embedding) >= carryThreshold {
				row.Rejected = k.rejected
				if k.person != "" && k.by == ByUser {
					row.Person, row.AssignedBy = k.person, ByUser
				}
				break
			}
		}
		if row.Person == "" {
			if id, sim := best(centres, &f.Embedding, row.rejectedSet()); id != "" {
				switch {
				case sim >= AssignThreshold && f.Quality >= MinQuality:
					row.Person, row.AssignedBy = id, ByAuto
				case sim >= ReviewThreshold:
					row.Suggested, row.SuggestScore = id, float64(sim)
				}
			}
		}
		_, err := tx.DB().NewQuery(`INSERT INTO faces (id, workspace, item, x, y, w, h, landmarks, score, quality, embedding, person, assignedBy, suggested, suggestScore, rejected, created)
			VALUES ({:id}, {:ws}, {:item}, {:x}, {:y}, {:w}, {:h}, {:lm}, {:score}, {:q}, {:emb}, '', '', {:sug}, {:sugScore}, {:rej}, {:now})`).
			Bind(dbx.Params{"id": row.ID, "ws": workspace, "item": p.ID, "x": f.X, "y": f.Y, "w": f.W, "h": f.H, "lm": string(lm),
				"score": f.Score, "q": f.Quality, "emb": row.Embedding, "sug": row.Suggested, "sugScore": row.SuggestScore, "rej": row.Rejected, "now": now}).Execute()
		if err != nil {
			return fmt.Errorf("store face of %s: %w", p.ID, err)
		}
		if row.Person != "" {
			person, by := row.Person, row.AssignedBy
			row.Person, row.AssignedBy = "", ""
			if err := assign(tx, row, person, by); err != nil {
				return err
			}
		}
	}
	if _, err := tx.DB().NewQuery(`INSERT INTO face_scans (item, workspace, version, step, faces, scanned) VALUES ({:id}, {:ws}, {:v}, {:step}, {:n}, {:now})
		ON CONFLICT(item) DO UPDATE SET version = excluded.version, step = excluded.step, faces = excluded.faces, scanned = excluded.scanned`).
		Bind(dbx.Params{"id": p.ID, "ws": workspace, "v": p.Version, "step": ScanVersion, "n": len(found), "now": now}).Execute(); err != nil {
		return err
	}
	if err := compass.ClearFailure(tx, p.ID, compass.TaskFaces); err != nil {
		return err
	}
	if len(found) == 0 {
		return nil
	}
	var fresh int
	if err := tx.DB().NewQuery(`UPDATE face_settings SET newFaces = newFaces + {:n} WHERE workspace = {:ws} RETURNING newFaces`).
		Bind(dbx.Params{"n": len(found), "ws": workspace}).Row(&fresh); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if fresh >= ClusterAfter {
		if _, err := tx.DB().NewQuery(`UPDATE face_settings SET newFaces = 0 WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
			return err
		}
		_, err := jobs.Enqueue(context.Background(), tx, s.Now(), jobs.Spec{Type: JobCluster, Target: workspace, Workspace: workspace}, nil)
		return err
	}
	return nil
}
