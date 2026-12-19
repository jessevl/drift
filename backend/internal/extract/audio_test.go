// @file audio_test.go
// @description Tests the audio tags read from an ID3v2 header, and that untagged or foreign data gives nothing.
package extract_test

import (
	"bytes"
	"encoding/binary"
	"reflect"
	"testing"

	"drift/internal/extract"
)

func id3Frames(frames map[string]string, order []string) []byte {
	var body []byte
	for _, id := range order {
		text := append([]byte{0}, frames[id]...)
		f := append([]byte(id), 0, 0, 0, 0, 0, 0)
		binary.BigEndian.PutUint32(f[4:], uint32(len(text)))
		body = append(body, append(f, text...)...)
	}
	n := len(body)
	head := []byte{'I', 'D', '3', 3, 0, 0, byte(n >> 21 & 0x7f), byte(n >> 14 & 0x7f), byte(n >> 7 & 0x7f), byte(n & 0x7f)}
	return append(append(head, body...), bytes.Repeat([]byte{0xFF, 0xFB, 0x90, 0x00}, 32)...)
}

func TestAudioTags(t *testing.T) {
	data := id3Frames(map[string]string{"TIT2": "A Song", "TPE1": "The Band", "TALB": "The Album", "TYER": "1999", "TRCK": "3/10"}, []string{"TIT2", "TPE1", "TALB", "TYER", "TRCK"})
	got := extract.AudioTags(bytes.NewReader(data))
	want := map[string]any{"title": "A Song", "artist": "The Band", "album": "The Album", "year": 1999, "track": 3}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("tags = %v, want %v", got, want)
	}
	if extract.AudioTags(bytes.NewReader([]byte("not audio"))) != nil {
		t.Error("foreign data must give no tags")
	}
}
