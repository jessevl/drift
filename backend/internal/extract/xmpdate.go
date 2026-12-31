// @file xmpdate.go
// @description The capture date of an XMP packet: editors, and phones that save a screenshot, write it there when a file has no EXIF date.
// Used by: dates.go (ImageTaken, after the EXIF blocks).
package extract

import (
	"bytes"
	"regexp"
	"strings"
	"time"
)

var (
	xmpStart = []byte("<x:xmpmeta")
	xmpEnd   = []byte("</x:xmpmeta>")
	// The value is an attribute (name="...") or an element (<name>...</name>).
	xmpDate = regexp.MustCompile(`(photoshop:DateCreated|exif:DateTimeOriginal|xmp:CreateDate)(?:\s*=\s*["']|>)\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?`)
)

// xmpFields in the order they are believed: when the picture was made, then when the file was.
var xmpFields = []string{"exif:DateTimeOriginal", "photoshop:DateCreated", "xmp:CreateDate"}

// xmpTaken reads the capture time of the first XMP packet in an image head; the zero Taken when there is none.
func xmpTaken(head []byte) Taken {
	start := bytes.Index(head, xmpStart)
	if start < 0 {
		return Taken{}
	}
	packet := head[start:]
	if end := bytes.Index(packet, xmpEnd); end >= 0 {
		packet = packet[:end]
	}
	found := map[string]Taken{}
	for _, m := range xmpDate.FindAllSubmatch(packet, 16) {
		wall, err := time.Parse("2006-01-02T15:04:05", string(m[2]))
		if err != nil {
			if wall, err = time.Parse("2006-01-02T15:04", string(m[2])); err != nil {
				continue
			}
		}
		t := Taken{At: wall}
		if zone := strings.Replace(string(m[3]), "Z", "+00:00", 1); zone != "" {
			if offset, ok := parseZone(zone); ok {
				t = Taken{At: wall.Add(-time.Duration(offset) * time.Minute), Offset: offset, HasOffset: true}
			}
		}
		if _, seen := found[string(m[1])]; !seen && plausible(t.At) {
			found[string(m[1])] = t
		}
	}
	for _, field := range xmpFields {
		if t, ok := found[field]; ok {
			return t
		}
	}
	return Taken{}
}
