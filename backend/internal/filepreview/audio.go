// @file audio.go
// @description GET /api/items/{id}/audio-info: the tags of an audio file (title, artist, album, year, track) that the extract job stored in `meta.audio`. Nothing is read from the file on request.
// Used by: routes.go. Contract in docs/api/previews.md.
package filepreview

import (
	"encoding/json"
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// audioInfo answers with `meta.audio`, or an empty object while the extract job has not run or the file has no tags.
func (s *Server) audioInfo(e *core.RequestEvent) error {
	src, err := s.sourceOf(e, false)
	if err != nil {
		return err
	}
	var meta string
	_ = e.App.DB().NewQuery("SELECT COALESCE(CAST(meta AS TEXT), '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": e.Request.PathValue("id")}).Row(&meta)
	var parsed struct {
		Audio map[string]any `json:"audio"`
	}
	_ = json.Unmarshal([]byte(meta), &parsed)
	if parsed.Audio == nil {
		parsed.Audio = map[string]any{}
	}
	e.Response.Header().Set("ETag", `"`+src.SHA+`-audio"`)
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	return e.JSON(http.StatusOK, parsed.Audio)
}
