// @file routes.go
// @description The Compass endpoints. For everyone signed in: GET /api/compass (which AI features may show), GET /api/compass/search (by meaning or by picture), POST /api/compass/rewrite (chosen blocks of a page rewritten, streamed) and POST /api/compass/write (translated, or key points; routes_write.go). For the server owner: GET/PUT /api/compass/settings, POST /api/compass/test and POST /api/compass/catchup. The browser never talks to Compass itself; any failure is "no AI result this time", shown only in Settings.
// Used by: internal/server (RegisterRoutes).
package compass

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/search"
	"drift/internal/workspaces"
)

// RegisterRoutes binds the endpoints.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/compass", s.features).Bind(auth)
	r.GET("/api/compass/search", s.search).Bind(auth)
	r.POST("/api/compass/rewrite", s.rewrite).Bind(auth)
	r.POST("/api/compass/write", s.write).Bind(auth)
	r.GET("/api/compass/settings", s.getSettings).Bind(auth)
	r.PUT("/api/compass/settings", s.putSettings).Bind(auth)
	r.POST("/api/compass/test", s.test).Bind(auth)
	r.POST("/api/compass/catchup", s.catchup).Bind(auth)
	r.GET("/api/compass/usage", s.usage).Bind(auth)
}

var errOff = router.NewApiError(http.StatusNotFound, "This is not available", nil)

func (s *Service) features(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	// A Compass that is not ready yet is read again now (at most every RetryEvery), so a tab opened before it came up
	// sees its features on the next ask; `pending` tells the app to ask again soon.
	if s.Pending() && s.sinceCaps() >= RetryEvery {
		ctx, cancel := context.WithTimeout(e.Request.Context(), 4*time.Second)
		_ = s.Refresh(ctx)
		cancel()
	}
	return e.JSON(http.StatusOK, map[string]any{"features": s.Features(), "pending": s.Pending()})
}

// cutBytes cuts s to at most n bytes on a character boundary.
func cutBytes(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

type searchItem struct {
	search.ItemResult
	Score float32 `json:"score"`
}

func (s *Service) search(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	ws := q.Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	text := cutBytes(strings.TrimSpace(q.Get("q")), 200)
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 8
	}
	empty := map[string]any{"items": []any{}}
	if len([]rune(text)) < 2 {
		return e.JSON(http.StatusOK, empty)
	}
	ctx, cancel := context.WithTimeout(e.Request.Context(), 20*time.Second)
	defer cancel()
	var hits []Hit
	var err error
	switch q.Get("kind") {
	case "pictures":
		hits, err = s.Pictures(ctx, ws, text, limit)
	case "meaning", "":
		hits, err = s.Meaning(ctx, ws, text, limit)
	default:
		return router.NewBadRequestError("kind must be meaning or pictures", nil)
	}
	if err != nil || len(hits) == 0 {
		return e.JSON(http.StatusOK, empty) // no AI result this time
	}
	ids := make([]string, len(hits))
	score := map[string]Hit{}
	for i, h := range hits {
		ids[i], score[h.Item] = h.Item, h
	}
	rows, err := search.ItemsByID(e.App, ws, ids)
	if err != nil {
		return err
	}
	out := make([]searchItem, len(rows))
	for i, r := range rows {
		h := score[r.ID]
		r.Match, r.Snippet = "meaning", h.Snippet
		out[i] = searchItem{r, h.Score}
	}
	return e.JSON(http.StatusOK, map[string]any{"items": out})
}

// Rewrite bounds: what a person may send (Compass rewrites the first 600 words and returns the rest unchanged).
const (
	maxInput  = 20000
	maxBlocks = 100
)

// RewriteModes are the rewrites the page editor offers, as Compass names them.
var RewriteModes = []string{"fix", "shorter", "simpler", "formal", "casual", "summarize"}

// rewrite streams the rewritten blocks as server-sent events: `delta` {text} while they are written (blocks separated
// by blank lines), then `done` {blocks, model}, or `error`. One block comes back for each block sent, except for
// summarize (one block). The page shows the change as a diff to accept or reject; nothing is applied here.
func (s *Service) rewrite(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	if !s.Enabled(FeatureRewrite) {
		return errOff
	}
	var in struct {
		Mode   string   `json:"mode"`
		Blocks []string `json:"blocks"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	if !slices.Contains(RewriteModes, in.Mode) {
		return router.NewBadRequestError("mode must be one of "+strings.Join(RewriteModes, ", "), nil)
	}
	size, text := 0, false
	for _, b := range in.Blocks {
		size += len(b)
		text = text || strings.TrimSpace(b) != ""
	}
	if len(in.Blocks) == 0 || len(in.Blocks) > maxBlocks || !text || size > maxInput {
		return router.NewBadRequestError("blocks must be 1 to 100 texts, 1 to 20000 bytes in all", nil)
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
		send("error", map[string]string{"message": "No rewrite this time"})
		return nil
	}
	input := map[string]any{"mode": in.Mode, "blocks": in.Blocks}
	res, err := s.Client().Stream(ctx, "rewrite", input, func(delta string) { send("delta", map[string]string{"text": delta}) })
	if err != nil {
		s.noteFailure(err)
		return fail()
	}
	var out struct {
		Blocks []string `json:"blocks"`
	}
	want := len(in.Blocks)
	if in.Mode == "summarize" {
		want = 1
	}
	if err := json.Unmarshal(res.Output, &out); err != nil || len(out.Blocks) != want {
		return fail()
	}
	send("done", map[string]any{"blocks": out.Blocks, "model": res.Model})
	return nil
}
