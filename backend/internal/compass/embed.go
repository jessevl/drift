// @file embed.go
// @description The two embedding steps of the background run. Pictures: photos without an image-space vector for their current version and Compass's image model get one from their 768 px preview (`/v1/embed`, space image), except while People still has to analyse them: the faces call brings the vector along (one call for both). Meaning: names and text (a page's text, a document's extracted text, cut into chunks of about 120 words, at most 12) of everything that is not a photo, video or song, embedded as passages once they rest, and again when they change or the model does. Inputs go in batches; when a batch fails for a reason other than Compass itself, each item is sent alone, so only the one Compass cannot handle is recorded as failed (failures.go) and the others are stored.
// Used by: backlog.go.
package compass

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
)

// pictureBatch is how many previews go in one call (Compass takes up to 16).
const pictureBatch = 8

// photoCondition is the media index's condition narrowed to photos (as People's scan uses it).
const photoCondition = `workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND mime LIKE 'image/%' AND hidden = 0`

// facesPending: People is on in this workspace and has not analysed this version yet (nor given up on it); its Compass
// call will bring the vector.
var facesPending = `(EXISTS (SELECT 1 FROM face_settings fs WHERE fs.workspace = items.workspace AND fs.enabled = 1 AND fs.paused = 0 AND fs.purging = 0)
	AND NOT EXISTS (SELECT 1 FROM face_scans sc WHERE sc.item = items.id AND sc.version = items.currentVersion)
	AND NOT ` + FailedFor(TaskFaces, "items.currentVersion", "''") + `)`

// groupResult is what one item of a batch got: its vectors, or the error of sending it alone.
type groupResult struct {
	model string
	vecs  [][]float32
	err   error
}

// embedGroups embeds a batch whose inputs belong to items (sizes: how many inputs each item has). When the batch fails
// for a reason of its own (a rejected input, a model error, an answer that could not be read), each item is sent alone.
// It returns errStop when Compass itself is the trouble.
func (s *Service) embedGroups(sizes []int, call func(from, to int) (Embedding, error)) ([]groupResult, error) {
	send := func(from, to int) (Embedding, error) {
		res, err := call(from, to)
		if err == nil && len(res.Vectors) != to-from {
			err = answerError(fmt.Sprintf("%d vectors for %d inputs", len(res.Vectors), to-from))
		}
		return res, err
	}
	total := 0
	for _, n := range sizes {
		total += n
	}
	out := make([]groupResult, len(sizes))
	res, err := send(0, total)
	if stop := s.stopOn(err); stop != nil {
		return nil, stop
	}
	if err == nil || len(sizes) == 1 {
		at := 0
		for g, n := range sizes {
			out[g] = groupResult{model: res.Model, err: err}
			if err == nil {
				out[g].vecs = res.Vectors[at : at+n]
			}
			at += n
		}
		return out, nil
	}
	at := 0
	for g, n := range sizes {
		one, err := send(at, at+n)
		if stop := s.stopOn(err); stop != nil {
			return nil, stop
		}
		out[g] = groupResult{model: one.Model, vecs: one.Vectors, err: err}
		at += n
	}
	return out, nil
}

// failed records that an item could not be embedded; only a database failure to record it is returned.
func (s *Service) failed(ws, item, task, stamp, model string, cause error) error {
	log.Printf("[compass] %s of %s: %v", task, item, cause)
	return RecordFailure(s.App, ws, item, task, stamp, model, cause)
}

func (s *Service) picturesStep(ctx context.Context, c *Client, ws, since string, cur *cursor) (int, error) {
	caps, _ := s.Caps()
	model := caps.ImageModel()
	params := dbx.Params{"ws": ws, "since": since, "model": model}
	where := photoCondition + ` AND updated >= {:since}
		AND NOT EXISTS (SELECT 1 FROM ai_done d WHERE d.item = items.id AND d.space = 'image' AND d.stamp = items.currentVersion AND d.model = {:model})
		AND NOT ` + FailedFor(TaskImage, "items.currentVersion", "{:model}")
	if caps.Faces {
		where += " AND NOT " + facesPending
	}
	var rows []struct {
		ID      string `db:"id"`
		Version string `db:"currentVersion"`
		Updated string `db:"updated"`
		Thumbs  string `db:"thumbs"`
	}
	if err := s.App.DB().NewQuery(`SELECT id, currentVersion, updated, COALESCE(CAST(thumbs AS TEXT), '') AS thumbs FROM items WHERE ` + where + cur.where(params) +
		` ORDER BY updated DESC, id DESC LIMIT ` + fmt.Sprint(pictureBatch)).Bind(params).All(&rows); err != nil {
		return 0, fmt.Errorf("list photos: %w", err)
	}
	var imgs [][]byte
	var idx []int
	for i, r := range rows {
		cur.Updated, cur.ID = r.Updated, r.ID
		if b := s.variant(ctx, r.Thumbs, "m"); b != nil {
			imgs, idx = append(imgs, b), append(idx, i)
		}
	}
	if len(imgs) == 0 {
		return len(rows), nil
	}
	sizes := make([]int, len(imgs))
	for k := range sizes {
		sizes[k] = 1
	}
	got, err := s.embedGroups(sizes, func(from, to int) (Embedding, error) { return c.EmbedImages(ctx, Later, imgs[from:to]) })
	if err != nil {
		return 0, err
	}
	for k, i := range idx {
		r := rows[i]
		if got[k].err != nil {
			if err := s.failed(ws, r.ID, TaskImage, r.Version, model, got[k].err); err != nil {
				return 0, err
			}
			continue
		}
		if err := s.storeVectors(ws, r.ID, SpaceImage, got[k].model, r.Version, []Chunk{{Vec: got[k].vecs[0]}}); err != nil {
			return 0, err
		}
	}
	return len(rows), nil
}

// Text chunks: about chunkWords words each, at most maxChunks per item, and at most textBatch texts per call.
const (
	chunkWords = 120
	maxChunks  = 12
	textBatch  = 48
	snippetLen = 160
)

// textCondition: everything with a name worth finding by meaning, not photos, videos or songs.
const textCondition = `workspace = {:ws} AND deleted = '' AND hidden = 0
	AND NOT (type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%' OR mime LIKE 'audio/%'))`

// Chunks cuts an item's name and text into the passages that are embedded: the first carries the name.
func Chunks(name, text string) []string {
	words := strings.Fields(text)
	var out []string
	for start := 0; start < len(words) && len(out) < maxChunks; start += chunkWords {
		out = append(out, strings.Join(words[start:min(start+chunkWords, len(words))], " "))
	}
	if len(out) == 0 {
		return []string{name}
	}
	out[0] = name + "\n" + out[0]
	return out
}

func snippetOf(s string) string {
	if utf8.RuneCountInString(s) <= snippetLen {
		return s
	}
	return string([]rune(s)[:snippetLen]) + "…"
}

func (s *Service) textStep(ctx context.Context, c *Client, ws, since string, cur *cursor) (int, error) {
	caps, _ := s.Caps()
	model := caps.TextModel()
	rested := s.Now().Add(-settle).UTC().Format("2006-01-02 15:04:05.000Z")
	params := dbx.Params{"ws": ws, "since": since, "rested": rested, "model": model}
	where := textCondition + ` AND updated >= {:since} AND updated <= {:rested}
		AND NOT EXISTS (SELECT 1 FROM ai_done d WHERE d.item = items.id AND d.space = 'text' AND d.stamp = items.updated AND d.model = {:model})
		AND NOT ` + FailedFor(TaskText, "items.updated", "{:model}")
	var rows []struct {
		ID      string `db:"id"`
		Name    string `db:"name"`
		Updated string `db:"updated"`
		Text    string `db:"text"`
	}
	if err := s.App.DB().NewQuery(`SELECT id, name, updated, substr(docText, 1, 12000) AS text FROM items WHERE ` + where + cur.where(params) +
		` ORDER BY updated DESC, id DESC LIMIT 16`).Bind(params).All(&rows); err != nil {
		return 0, fmt.Errorf("list text: %w", err)
	}
	type part struct {
		row    int
		chunks []string
	}
	var parts []part
	var texts []string
	for i, r := range rows {
		ch := Chunks(displayName(r.Name), r.Text)
		if len(texts)+len(ch) > textBatch && len(texts) > 0 {
			break
		}
		cur.Updated, cur.ID = r.Updated, r.ID
		parts = append(parts, part{i, ch})
		texts = append(texts, ch...)
	}
	if len(texts) == 0 {
		return 0, nil
	}
	sizes := make([]int, len(parts))
	for g, p := range parts {
		sizes[g] = len(p.chunks)
	}
	got, err := s.embedGroups(sizes, func(from, to int) (Embedding, error) { return c.EmbedText(ctx, Later, "passage", texts[from:to]) })
	if err != nil {
		return 0, err
	}
	for g, p := range parts {
		r := rows[p.row]
		if got[g].err != nil {
			if err := s.failed(ws, r.ID, TaskText, r.Updated, model, got[g].err); err != nil {
				return 0, err
			}
			continue
		}
		chunks := make([]Chunk, len(p.chunks))
		for k, t := range p.chunks {
			if k == 0 {
				t = strings.TrimPrefix(strings.TrimPrefix(t, displayName(r.Name)), "\n")
			}
			chunks[k] = Chunk{N: k, Snippet: snippetOf(t), Vec: got[g].vecs[k]}
		}
		if err := s.storeVectors(ws, r.ID, SpaceText, got[g].model, r.Updated, chunks); err != nil {
			return 0, err
		}
	}
	return len(parts), nil
}

// displayName drops Drift's own extensions (.dpage, .dtasks, …): "Pancakes", not "Pancakes.dpage".
func displayName(name string) string {
	for _, ext := range []string{".dpage", ".dtasks", ".dboard", ".dbase", ".dsmart", ".dalbum"} {
		if strings.HasSuffix(strings.ToLower(name), ext) {
			return name[:len(name)-len(ext)]
		}
	}
	return name
}

// variant reads one thumbnail variant's bytes ("m" 768 px, "l" 1600 px WebP); nil when there is none.
func (s *Service) variant(ctx context.Context, thumbs, size string) []byte {
	var t map[string]string
	_ = json.Unmarshal([]byte(thumbs), &t)
	sha := t[size]
	if !blobs.SHAPattern.MatchString(sha) {
		return nil
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return nil
	}
	defer fs.Close()
	fs.SetContext(ctx)
	r, err := fs.GetReader(blobs.VariantKey(sha, size))
	if err != nil {
		return nil
	}
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, 8<<20))
	if err != nil {
		return nil
	}
	return b
}
