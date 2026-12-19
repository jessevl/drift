// @file routes_write.go
// @description POST /api/compass/write: what the page editor's AI panel asks for beside a rewrite. `translate` puts the chosen blocks in another
// language (Compass's translate task, one paragraph per block, so every block keeps its kind); `keypoints` writes one sentence and three points about the
// chosen text or the page above a "/" line (summary); `continue` writes the next paragraph from the page above (continue); `list`, `todo` and `table` turn
// the chosen blocks into list items, to-dos or table rows (reshape). Same stream as /api/compass/rewrite: `delta` {text} while it is written, then `done`
// {blocks, rows?, model}, or `error`. Nothing is applied here; the page shows the result first. All sit under the rewrite switch, and each shows only when
// Compass lists its task (writeFeatures): a feature per task, so list, todo and table are the one feature `reshape`.
// Used by: routes.go (RegisterRoutes), service.go (Features).
package compass

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/workspaces"
)

// The features the write route adds, one per kind; each needs the Compass task beside it.
const (
	FeatureTranslate = "translate" // chosen blocks in another language
	FeatureKeyPoints = "keypoints" // one sentence and three points about the chosen text or the page above
	FeatureContinue  = "continue"  // the next paragraph of the page above
	FeatureReshape   = "reshape"   // chosen blocks as a list, to-dos or a table
)

// writeKind is one kind of POST /api/compass/write: the feature it belongs to and the Compass task it needs.
type writeKind struct{ kind, feature, task string }

// writeKinds are the kinds, in the order the app lists their features.
var writeKinds = []writeKind{
	{"translate", FeatureTranslate, "translate"},
	{"keypoints", FeatureKeyPoints, "summary"},
	{"continue", FeatureContinue, "continue"},
	{"list", FeatureReshape, "reshape"},
	{"todo", FeatureReshape, "reshape"},
	{"table", FeatureReshape, "reshape"},
}

// TranslateTo are the languages Translate offers (the app's list).
var TranslateTo = []string{"en", "nl", "de", "fr", "es"}

// writeFeatures lists the write kinds that may show: rewrite is on and Compass lists the kind's task.
func (s *Service) writeFeatures() []string {
	if !s.Enabled(FeatureRewrite) {
		return nil
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []string
	for _, w := range writeKinds {
		if slices.Contains(s.caps.Tasks, w.task) && !slices.Contains(out, w.feature) {
			out = append(out, w.feature)
		}
	}
	return out
}

func (s *Service) write(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	var in struct {
		Kind   string   `json:"kind"`
		Blocks []string `json:"blocks"`
		To     string   `json:"to"`
		Title  string   `json:"title"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	i := slices.IndexFunc(writeKinds, func(w writeKind) bool { return w.kind == in.Kind })
	if i < 0 {
		return router.NewBadRequestError("kind must be translate, keypoints, continue, list, todo or table", nil)
	}
	if !slices.Contains(s.writeFeatures(), writeKinds[i].feature) {
		return errOff
	}
	size, text := 0, false
	for k, b := range in.Blocks {
		size += len(b)
		// One line per block: Compass's translate keeps paragraphs apart by blank lines.
		in.Blocks[k] = strings.Join(strings.Fields(b), " ")
		text = text || in.Blocks[k] != ""
	}
	if len(in.Blocks) == 0 || len(in.Blocks) > maxBlocks || !text || size > maxInput {
		return router.NewBadRequestError("blocks must be 1 to 100 texts, 1 to 20000 bytes in all", nil)
	}
	var input map[string]any
	switch in.Kind {
	case "translate":
		if !slices.Contains(TranslateTo, in.To) {
			return router.NewBadRequestError("to must be one of "+strings.Join(TranslateTo, ", "), nil)
		}
		for _, b := range in.Blocks {
			if b == "" {
				return router.NewBadRequestError("blocks to translate must not be empty", nil)
			}
		}
		input = map[string]any{"text": strings.Join(in.Blocks, "\n\n"), "to": in.To}
	case "keypoints", "continue":
		input = map[string]any{"title": in.Title, "text": strings.Join(in.Blocks, "\n")}
	default:
		input = map[string]any{"to": in.Kind, "blocks": in.Blocks}
	}

	ctx, cancel := context.WithTimeout(e.Request.Context(), 4*time.Minute)
	defer cancel()
	w := e.Response
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	send := func(event string, body any) {
		b, _ := json.Marshal(body)
		_, _ = w.Write([]byte("event: " + event + "\ndata: " + string(b) + "\n\n"))
		if flusher != nil {
			flusher.Flush()
		}
	}
	fail := func() error {
		send("error", map[string]string{"message": "No AI text this time"})
		return nil
	}
	res, err := s.Client().Stream(ctx, writeKinds[i].task, input, func(delta string) { send("delta", map[string]string{"text": delta}) })
	if err != nil {
		s.noteFailure(err)
		return fail()
	}
	var out struct {
		Text   string     `json:"text"`
		Dek    string     `json:"dek"`
		Points []string   `json:"points"`
		Items  []string   `json:"items"`
		Rows   [][]string `json:"rows"`
	}
	if err := json.Unmarshal(res.Output, &out); err != nil {
		return fail()
	}
	done := map[string]any{"model": res.Model}
	var blocks []string
	switch in.Kind {
	case "translate":
		// One paragraph per block, kept by Compass's grammar; anything else is no translation of these blocks.
		blocks = strings.Split(strings.TrimSpace(out.Text), "\n\n")
		if len(blocks) != len(in.Blocks) {
			return fail()
		}
		for k := range blocks {
			blocks[k] = strings.TrimSpace(blocks[k])
		}
	case "keypoints":
		if strings.TrimSpace(out.Dek) == "" || len(out.Points) == 0 {
			return fail()
		}
		blocks = append([]string{strings.TrimSpace(out.Dek)}, out.Points...)
	case "continue":
		if strings.TrimSpace(out.Text) == "" {
			return fail()
		}
		blocks = []string{strings.TrimSpace(out.Text)}
	case "table":
		// A header and at least one row, every row as wide as the header (Compass pads them).
		if len(out.Rows) < 2 || len(out.Rows[0]) < 2 {
			return fail()
		}
		for _, row := range out.Rows {
			if len(row) != len(out.Rows[0]) {
				return fail()
			}
		}
		blocks, done["rows"] = []string{}, out.Rows
	default:
		if len(out.Items) == 0 {
			return fail()
		}
		blocks = out.Items
	}
	done["blocks"] = blocks
	send("done", done)
	return nil
}
