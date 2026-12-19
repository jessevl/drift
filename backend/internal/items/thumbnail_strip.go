// @file thumbnail_strip.go
// @description PUT /api/items/{id}/thumbnail?strip=<frames>&duration=<seconds>: the sprite of evenly spaced frames the browser renders for a video, so tiles can scrub on hover. Stored as the `strip` variant beside the video's blob and described by `meta.strip`.
// Used by: thumbnail.go (putThumbnail). Contract in docs/api/previews.md.
//
// The browser draws about 16 frames of about 160 px into one WebP of 50 KB or so (a JPEG where it cannot encode WebP);
// the server decodes nothing but the image header (to check its size against the frame count) and never touches the video, so there is no ffmpeg.
package items

import (
	"bytes"
	"encoding/binary"
	"image/jpeg"
	"io"
	"net/http"
	"strconv"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/realtime"
	"drift/internal/types"
)

// Limits of a strip.
const (
	maxStripBytes  = 256 << 10
	minStripFrames = 2
	maxStripFrames = 32
	maxStripFrame  = 512 // pixels on a frame's long side
)

func putStrip(e *core.RequestEvent, store *blobs.Store, item *row) error {
	frames, err := strconv.Atoi(e.Request.URL.Query().Get("strip"))
	if err != nil || frames < minStripFrames || frames > maxStripFrames {
		return errInvalid("strip must be a frame count from 2 to 32")
	}
	duration, err := strconv.ParseFloat(e.Request.URL.Query().Get("duration"), 64)
	if err != nil || duration <= 0 || duration > 7*24*3600 {
		return errInvalid("duration must be the video's length in seconds")
	}
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, maxStripBytes+1)
	body, err := io.ReadAll(e.Request.Body)
	if err != nil {
		return router.NewApiError(http.StatusRequestEntityTooLarge, "The strip is larger than 256 KB", nil)
	}
	// A WebP, or a JPEG from a browser that cannot encode WebP (Safari): only the header is read.
	variant := blobs.VariantStrip
	w, h, ok := webpSize(body)
	if !ok {
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(body))
		if err != nil {
			return errInvalid("The strip must be a WebP or JPEG image")
		}
		w, h, ok, variant = cfg.Width, cfg.Height, true, blobs.VariantStripJPEG
	}
	if w%frames != 0 || w/frames > maxStripFrame || h > maxStripFrame {
		return errInvalid("The strip must be the frames side by side, each at most 512 px")
	}

	var current struct {
		Mime string `db:"mime"`
		SHA  string `db:"sha"`
	}
	if err := e.App.DB().NewQuery(`SELECT i.mime AS mime, COALESCE(b.sha256, '') AS sha FROM items i
		LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).
		Bind(dbx.Params{"id": item.ID}).One(&current); err != nil {
		return err
	}
	if item.Type != types.TypeFile || len(current.Mime) < 6 || current.Mime[:6] != "video/" || !blobs.SHAPattern.MatchString(current.SHA) {
		return errInvalid("Only a video takes a scrub strip")
	}
	fs, err := e.App.NewFilesystem()
	if err != nil {
		return e.InternalServerError("Failed to store the strip", err)
	}
	defer fs.Close()
	fs.SetContext(e.Request.Context())
	if err := fs.Upload(body, blobs.VariantKey(current.SHA, variant)); err != nil {
		return e.InternalServerError("Failed to store the strip", err)
	}
	// One strip per video: a strip in the other format (a new capture from another browser) is dropped.
	other := blobs.VariantStripJPEG
	if variant == blobs.VariantStripJPEG {
		other = blobs.VariantStrip
	}
	_ = fs.Delete(blobs.VariantKey(current.SHA, other))
	patch := `{"strip":{"frames":` + strconv.Itoa(frames) + `,"duration":` + strconv.FormatFloat(duration, 'f', 3, 64) + `}}`
	if _, err := e.App.DB().NewQuery(`UPDATE items SET meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, {:patch}) WHERE id = {:id}`).
		Bind(dbx.Params{"patch": patch, "id": item.ID}).Execute(); err != nil {
		return e.InternalServerError("Failed to save the strip", err)
	}
	TouchListings(item.Workspace, item.Parent)
	realtime.NotifyFolders(e.App, item.Workspace, item.Parent)
	return e.JSON(http.StatusOK, map[string]any{"strip": map[string]any{"frames": frames, "duration": duration}})
}

// webpSize reads the canvas size from a WebP header (VP8, VP8L or VP8X).
func webpSize(b []byte) (w, h int, ok bool) {
	if len(b) < 30 || !bytes.Equal(b[:4], []byte("RIFF")) || !bytes.Equal(b[8:12], []byte("WEBP")) {
		return 0, 0, false
	}
	switch string(b[12:16]) {
	case "VP8 ":
		if len(b) < 30 || b[23] != 0x9d || b[24] != 0x01 || b[25] != 0x2a {
			return 0, 0, false
		}
		return int(binary.LittleEndian.Uint16(b[26:]) & 0x3fff), int(binary.LittleEndian.Uint16(b[28:]) & 0x3fff), true
	case "VP8L":
		if b[20] != 0x2f {
			return 0, 0, false
		}
		v := binary.LittleEndian.Uint32(b[21:])
		return int(v&0x3fff) + 1, int(v>>14&0x3fff) + 1, true
	case "VP8X":
		return int(uint32(b[24])|uint32(b[25])<<8|uint32(b[26])<<16) + 1, int(uint32(b[27])|uint32(b[28])<<8|uint32(b[29])<<16) + 1, true
	}
	return 0, 0, false
}
