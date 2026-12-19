// @file audio.go
// @description Tags of an audio file (title, artist, album, year, track) from ID3v1/v2, MP4 and Vorbis/FLAC, read with the pure-Go dhowden/tag, stored on the item as `meta.audio` for the audio viewer.
// Used by: extract.go (audio files), internal/filepreview (GET /api/items/{id}/audio-info).
package extract

import (
	"io"
	"strings"

	"github.com/dhowden/tag"
)

// AudioTags reads the tags of an audio stream; nil when the file has none or is not a format the reader knows.
func AudioTags(r io.ReadSeeker) map[string]any {
	m, err := tag.ReadFrom(r)
	if err != nil {
		return nil
	}
	info := map[string]any{}
	for key, value := range map[string]string{"title": m.Title(), "artist": m.Artist(), "album": m.Album()} {
		clean := strings.TrimSpace(strings.Map(func(r rune) rune {
			if r < 32 {
				return -1
			}
			return r
		}, value))
		if clean != "" {
			info[key] = clean
		}
	}
	if y := m.Year(); y > 0 {
		info["year"] = y
	}
	if track, _ := m.Track(); track > 0 {
		info["track"] = track
	}
	if len(info) == 0 {
		return nil
	}
	return info
}
