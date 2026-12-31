// @file extract.go
// @description The `extract` job: reads what is inside an uploaded file (text for search, capture dates for the Photos timeline, page counts and durations) and stores it on the items that hold the blob.
// Used by: internal/server (registration; queued with every new blob and every new file version).
//
// Text goes into `docText` (the full-text index picks it up through the items trigger) and the first words into
// `excerpt`; dates go into `takenAt`; the rest joins `meta` as a JSON patch (with the place name of a GPS position), next to the size the thumbnail job writes.
// Nothing here touches `updated`: extracting is not an edit, and a list sorted by modification time must not move.
package extract

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/places"
	"drift/internal/thumbs"
)

// JobType is the job type name.
const JobType = "extract"

// Limits of the extraction.
const (
	// MaxTextBytes is the field maximum of `docText`; longer text is cut.
	MaxTextBytes = 10_000_000
	// MaxPDFPages bounds how much of a long PDF is read.
	MaxPDFPages = 50
	// excerptRunes is the length of the excerpt kept for previews.
	excerptRunes = 200
	// sniffBytes is how much of the head of an image or video is read for dates.
	sniffBytes = 1 << 20
)

// PDFReader reads the text of a PDF; internal/thumbs.Generator does, sharing its PDFium instance.
type PDFReader interface {
	PDFText(ctx context.Context, path string, maxPages int) (text string, pages int, err error)
}

// ErrUnsupported means the file yields nothing (damaged, encrypted, not what its type says); the job ends without retries.
var ErrUnsupported = errors.New("extract: nothing to extract from this file")

// Worker runs extraction jobs.
type Worker struct {
	Store *blobs.Store
	PDF   PDFReader
	// Changed is called with the blob hash after items received extracted fields. May be nil.
	Changed func(sha string)
	// PhotoExtracted is called once per photo or video item that was read (the memories debounce counts upload batches with it). May be nil.
	PhotoExtracted func(workspace string)
	// Analyze is called with a blob that was just read, so the analyze job can pair live photos and bursts by what was found (it
	// hashes the photo too when its thumbnails exist). May be nil.
	Analyze func(workspace, sha, mime string)
	// WorkspaceChanged is called after a job changed what the Photos summaries and the smart folders of a workspace read with SQL (the screenshot backfill marks, a new `takenAt`). May be nil.
	WorkspaceChanged func(workspace string)
	// Extracted is called for the workspace of every item whose text was stored (Compass reads documents soon after).
	Extracted func(workspace string)
}

// Register adds the handler to the job manager. Extraction reads whole files, so it is low priority and one at a time.
func (w *Worker) Register(m *jobs.Manager) {
	m.Register(JobType, w.Handle, jobs.Options{Concurrency: 1, MaxAttempts: maxAttempts, Priority: -5})
}

// Enqueue queues an extraction job for a blob unless nothing can be read from its type.
func Enqueue(ctx context.Context, m *jobs.Manager, workspace, sha, mime string) error {
	if KindOf(mime) == KindNone {
		return nil
	}
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: JobType, Target: sha, Workspace: workspace})
	return err
}

// Kind is what is read from a file.
type Kind int

const (
	KindNone Kind = iota
	KindText
	KindDOCX
	KindPDF
	KindImage
	KindVideo
	KindAudio
)

const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

// KindOf classifies a MIME type.
func KindOf(mime string) Kind {
	mime = strings.ToLower(strings.TrimSpace(strings.SplitN(mime, ";", 2)[0]))
	switch {
	case mime == "text/plain", mime == "text/markdown", mime == "text/csv", mime == "text/tab-separated-values",
		mime == "text/yaml", mime == "application/json":
		return KindText
	case mime == "application/pdf":
		return KindPDF
	case mime == docxMime:
		return KindDOCX
	case strings.HasPrefix(mime, "image/"):
		return KindImage
	case strings.HasPrefix(mime, "video/"):
		return KindVideo
	case strings.HasPrefix(mime, "audio/"):
		return KindAudio
	}
	return KindNone
}

// result is what one extraction produced.
type result struct {
	text    string
	meta    map[string]any
	takenAt time.Time
	// takenOffset is where the photo was taken in minutes east of UTC; nil when unknown (takenAt is then the wall clock).
	takenOffset *int
	// geo is set for images and videos: the position below (or none) replaces what the item had.
	geo    bool
	pos    Position
	hasPos bool
	// head is the start of an image, kept so the screenshot heuristic can look for a camera make; nil for other kinds.
	head []byte
	// group is the live photo or burst key found in the file's own metadata (an image's name can add a burst key per item).
	group *Group
	// motion is the video embedded in a motion photo.
	motion *Motion
}

// Handle extracts from the blob named by job.Target.
func (w *Worker) Handle(ctx context.Context, job jobs.Job) error {
	sha := job.Target
	if !blobs.SHAPattern.MatchString(sha) {
		return fmt.Errorf("invalid blob hash %q", sha)
	}
	var blob struct {
		Size int64  `db:"size"`
		Mime string `db:"mime"`
	}
	if err := w.Store.App.DB().NewQuery("SELECT size, mime FROM blobs WHERE sha256 = {:sha} ORDER BY size DESC LIMIT 1").
		Bind(dbx.Params{"sha": sha}).One(&blob); err != nil {
		return nil // collected before its turn
	}
	if blob.Size == 0 {
		return errors.New("the blob has not been uploaded yet") // retried with backoff
	}
	kind := KindOf(blob.Mime)
	if kind == KindNone {
		return nil
	}

	res, err := w.read(ctx, sha, kind)
	if errors.Is(err, ErrUnsupported) {
		return nil
	}
	if err != nil {
		return err
	}
	err = w.store(sha, res)
	if errors.Is(err, errNoHolder) && job.Attempt >= maxAttempts {
		return nil // the item was deleted before its turn: nothing holds the blob, nothing to record
	}
	return err
}

// takenLayout is how `items.takenAt` is stored.
const takenLayout = "2006-01-02 15:04:05.000Z"

// maxAttempts is how often the extraction job is tried (see Register).
const maxAttempts = 3

// errNoHolder means no file version references the blob (yet): retried, and skipped on the last attempt.
var errNoHolder = errors.New("no file holds the blob yet")

// read opens the blob and extracts according to its kind.
func (w *Worker) read(ctx context.Context, sha string, kind Kind) (*result, error) {
	switch kind {
	case KindText:
		r, _, _, err := w.Store.Open(sha)
		if err != nil {
			return nil, err
		}
		defer r.Close()
		text, err := readText(r)
		if err != nil {
			return nil, err
		}
		return &result{text: text}, nil
	case KindImage:
		r, size, err := w.Store.OpenSeeker(sha)
		if err != nil {
			return nil, err
		}
		defer r.Close()
		head, err := io.ReadAll(io.LimitReader(r, sniffBytes))
		if err != nil {
			return nil, err
		}
		taken := ImageTaken(head)
		res := &result{takenAt: taken.At, takenOffset: taken.offsetPtr(), head: head, geo: true}
		res.pos, res.hasPos = ImagePosition(head)
		res.group = ImageGroup(head, "")
		if m, ok := ImageMotion(r, head, size); ok {
			res.motion = &m
		}
		if facts := ImageFacts(head); facts != nil {
			res.meta = map[string]any{"exif": facts}
		}
		return res, nil
	case KindAudio:
		r, _, err := w.Store.OpenSeeker(sha)
		if err != nil {
			return nil, err
		}
		defer r.Close()
		info := AudioTags(r)
		if info == nil {
			return nil, ErrUnsupported
		}
		return &result{meta: map[string]any{"audio": info}}, nil
	case KindVideo:
		r, _, err := w.Store.OpenSeeker(sha)
		if err != nil {
			return nil, err
		}
		defer r.Close()
		res := &result{meta: map[string]any{}, geo: true}
		res.pos, res.hasPos = VideoPosition(r)
		if qt, ok := VideoTaken(r); ok {
			res.takenAt, res.takenOffset = qt.At, qt.offsetPtr() // the iPhone's own clock and zone beat the UTC `mvhd`
		}
		if g := VideoGroup(r); g != nil {
			res.meta["group"] = g
		} else {
			res.meta["group"] = nil // a null removes the key
		}
		if info, ok := ParseMP4(r); ok {
			if res.takenOffset == nil {
				res.takenAt = info.Created
			}
			if info.Duration > 0 {
				res.meta["duration"] = info.Duration
			}
		}
		return res, nil
	}

	path, err := w.stage(ctx, sha)
	if err != nil {
		return nil, err
	}
	defer os.Remove(path)
	switch kind {
	case KindDOCX:
		text, err := readDOCX(path)
		if err != nil {
			return nil, err
		}
		return &result{text: text}, nil
	case KindPDF:
		if w.PDF == nil {
			return nil, ErrUnsupported
		}
		text, pages, err := w.PDF.PDFText(ctx, path, MaxPDFPages)
		if err != nil {
			if errors.Is(err, thumbs.ErrUnsupported) {
				return nil, ErrUnsupported
			}
			return nil, err
		}
		return &result{text: cleanText(text), meta: map[string]any{"pages": pages}}, nil
	}
	return nil, ErrUnsupported
}

// stage copies the blob to a temporary file for readers that need random access.
func (w *Worker) stage(ctx context.Context, sha string) (string, error) {
	dir := filepath.Join(w.Store.App.DataDir(), "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	r, _, _, err := w.Store.Open(sha)
	if err != nil {
		return "", err
	}
	defer r.Close()
	f, err := os.CreateTemp(dir, "extract-src-*")
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(f, &ctxReader{ctx: ctx, r: r}); err != nil {
		f.Close()
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), f.Close()
}

// ctxReader stops a long copy when the job is cancelled.
type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c *ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// store writes the result to every live item whose current version is the blob.
func (w *Worker) store(sha string, res *result) error {
	var items []struct {
		ID      string `db:"id"`
		Version string `db:"currentVersion"`
		Name    string `db:"name"`
		Mime    string `db:"mime"`
		WS      string `db:"workspace"`
		TakenAt string `db:"takenAt"`
		Undated bool   `db:"undated"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.currentVersion AS currentVersion, i.name AS name, i.mime AS mime, i.workspace AS workspace,
			COALESCE(i.takenAt, '') AS takenAt, COALESCE((SELECT ` + UndatedSQL + ` FROM items u WHERE u.id = i.id), 0) AS undated
		FROM blobs b JOIN file_versions v ON v.blob = b.id JOIN items i ON i.id = v.item AND i.currentVersion = v.id
		WHERE b.sha256 = {:sha} AND i.type = 'file'`).Bind(dbx.Params{"sha": sha}).All(&items)
	if err != nil {
		return err
	}
	if len(items) == 0 {
		// Nothing references the blob yet: the job ran between the bytes arriving and the file being created. Retried.
		var versions int
		if err := w.Store.App.DB().NewQuery("SELECT COUNT(*) FROM file_versions v JOIN blobs b ON b.id = v.blob WHERE b.sha256 = {:sha}").Bind(dbx.Params{"sha": sha}).Row(&versions); err == nil && versions == 0 {
			return errNoHolder
		}
		return nil
	}
	meta := "{}"
	if len(res.meta) > 0 {
		b, _ := json.Marshal(res.meta)
		meta = string(b)
	}
	taken := ""
	if !res.takenAt.IsZero() {
		taken = res.takenAt.UTC().Format(takenLayout)
	}
	var offset any // NULL: unknown
	if res.takenOffset != nil {
		offset = *res.takenOffset
	}
	lat, lon := 0.0, 0.0 // (0, 0) is "no position": the column cannot hold NULL
	if res.hasPos {
		lat, lon = res.pos.Lat, res.pos.Lon
		// meta.place holds ids (labels are built when read, see internal/places); a position nothing can name keeps its
		// coordinates and has no place (a null removes the key).
		place := any(nil)
		if ref, ok := places.Locate(lat, lon); ok {
			place = ref
		}
		res.meta = mergeMeta(res.meta, map[string]any{"place": place})
	} else if res.geo {
		res.meta = mergeMeta(res.meta, map[string]any{"place": nil})
	}
	if res.geo {
		res.meta = mergeMeta(res.meta, map[string]any{"geo": 1, "tz": 1, "gx": GroupVersion}) // read: the gps, time-zone and group backfills skip it
	}
	if len(res.meta) > 0 {
		b, _ := json.Marshal(res.meta)
		meta = string(b)
	}
	excerpt := firstRunes(strings.Join(strings.Fields(res.text), " "), excerptRunes)

	geo := 0
	if res.geo {
		geo = 1
	}
	for _, it := range items {
		itemMeta := meta
		taken := taken
		// Without a date in the file, its name may carry one. A photo with earlier versions keeps the date it had from them.
		if taken == "" && res.geo && (it.Undated || !w.hasEarlierVersion(it.ID)) {
			current, _ := time.Parse(takenLayout, it.TakenAt)
			if named := dateFromName(it.Name, current); !named.IsZero() {
				taken = named.Format(takenLayout)
			}
		}
		// A new version whose bytes carry no position (an export without EXIF) keeps the photo's earlier position and place.
		geoItem := geo
		if res.geo && !res.hasPos && w.hasEarlierVersion(it.ID) {
			geoItem = 0
		}
		if res.head != nil {
			// Per item: two files can share a blob under different names. Re-running overwrites the same key (idempotent).
			// A null removes a key, so a file that stopped being part of a group (a new version) loses `group` and `motion`.
			group := res.group
			if group == nil {
				group = burstFromName(it.Name)
			}
			var groupValue, motionValue any
			if group != nil {
				groupValue = group
			}
			if res.motion != nil {
				motionValue = res.motion
			}
			b, _ := json.Marshal(mergeMeta(res.meta, map[string]any{"screenshot": IsScreenshot(it.Name, it.Mime, res.head), "group": groupValue, "motion": motionValue}))
			itemMeta = string(b)
		}
		if geoItem != geo { // the patch must not clear the place it keeps
			var m map[string]any
			if json.Unmarshal([]byte(itemMeta), &m) == nil {
				delete(m, "place")
				b, _ := json.Marshal(m)
				itemMeta = string(b)
			}
		}
		// The version guard keeps a slow job from writing the text of an older file over a newer upload.
		// A position the user set by hand (meta.geoSource = "manual") outlives a re-read of the file: it keeps lat, lon and place.
		const manual = `COALESCE(json_extract(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.geoSource'), '') = 'manual'`
		_, err := w.Store.App.DB().NewQuery(`UPDATE items SET docText = {:text}, excerpt = {:excerpt},
			meta = CASE WHEN ` + manual + ` THEN json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, json_remove({:meta}, '$.place', '$.geo'))
				ELSE json_patch(CASE WHEN {:geo} = 1 THEN json_remove(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.place') ELSE CASE WHEN json_valid(meta) THEN meta ELSE '{}' END END, {:meta}) END,
			takenAt = CASE WHEN {:taken} != '' THEN {:taken} ELSE takenAt END,
			takenOffset = CASE WHEN {:taken} != '' THEN {:offset} ELSE takenOffset END,
			lat = CASE WHEN {:geo} = 1 AND NOT ` + manual + ` THEN {:lat} ELSE lat END, lon = CASE WHEN {:geo} = 1 AND NOT ` + manual + ` THEN {:lon} ELSE lon END
			WHERE id = {:id} AND currentVersion = {:version}`).
			Bind(dbx.Params{"text": res.text, "excerpt": excerpt, "meta": itemMeta, "taken": taken, "offset": offset, "geo": geoItem, "lat": lat, "lon": lon, "id": it.ID, "version": it.Version}).Execute()
		if err != nil {
			return fmt.Errorf("store extraction on %s: %w", it.ID, err)
		}
		if res.head != nil {
			w.refreshWords(it.ID)
		}
		if res.geo && w.PhotoExtracted != nil {
			w.PhotoExtracted(it.WS)
		}
		// A new capture date moves the photo on the timeline and in `taken` rules; the raw SQL above tells no record hook.
		if taken != "" && w.WorkspaceChanged != nil {
			w.WorkspaceChanged(it.WS)
		}
		if w.Extracted != nil {
			w.Extracted(it.WS)
		}
	}
	if w.Changed != nil {
		w.Changed(sha)
	}
	if res.geo && w.Analyze != nil {
		w.Analyze(items[0].WS, sha, items[0].Mime)
	}
	return nil
}

func firstRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// mergeMeta returns a copy of base with extra added.
func mergeMeta(base, extra map[string]any) map[string]any {
	out := make(map[string]any, len(base)+len(extra))
	for k, v := range base {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

// hasEarlierVersion reports whether the item has more than one version (its current bytes are not its first).
func (w *Worker) hasEarlierVersion(item string) bool {
	var n int
	if err := w.Store.App.DB().NewQuery("SELECT COUNT(*) FROM file_versions WHERE item = {:id}").Bind(dbx.Params{"id": item}).Row(&n); err != nil {
		return false
	}
	return n > 1
}
