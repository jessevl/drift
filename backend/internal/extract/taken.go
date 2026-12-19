// @file taken.go
// @description UTC offsets of capture times: parsing an EXIF offset tag, deriving the offset from the GPS clock (GPSDateStamp and GPSTimeStamp against DateTimeOriginal, rounded to 15 minutes), and the QuickTime creation date with its offset.
// Used by: dates.go (ImageTaken), extract.go and backfill_tz.go (VideoTaken).
//
// No time-zone polygons are needed: the GPS clock is UTC, the camera clock is local, and their difference is the zone's
// offset to within the staleness of the last fix, which rounding to the quarter hour absorbs.
package extract

import (
	"bytes"
	"encoding/binary"
	"io"
	"math"
	"regexp"
	"time"
)

// EXIF GPS tags for the clock.
const (
	tagGPSTimeStamp = 0x0007 // three rationals: hour, minute, second (UTC)
	tagGPSDateStamp = 0x001D // "2021:07:14" (UTC)
)

// maxOffsetMinutes is the largest real UTC offset (UTC+14); anything beyond is a damaged tag.
const maxOffsetMinutes = 14 * 60

// offsetPtr is the offset as a pointer: nil when it is unknown.
func (t Taken) offsetPtr() *int {
	if !t.HasOffset {
		return nil
	}
	return &t.Offset
}

// parseZone parses "+02:00" (also "+0200") into minutes east of UTC.
func parseZone(s string) (int, bool) {
	for _, layout := range []string{"-07:00", "-0700"} {
		if z, err := time.Parse(layout, s); err == nil {
			_, off := z.Zone()
			if m := off / 60; m >= -maxOffsetMinutes && m <= maxOffsetMinutes {
				return m, true
			}
		}
	}
	return 0, false
}

// gpsOffset derives the offset of a wall-clock capture time from the GPS date and time stamps of the GPS IFD.
func gpsOffset(tiff []byte, order binary.ByteOrder, gpsIFD int, wall time.Time) (int, bool) {
	var date string
	var hours float64
	var haveTime bool
	for _, e := range readIFD(tiff, gpsIFD, order) {
		switch e.tag {
		case tagGPSDateStamp:
			date = e.ascii(tiff, order)
		case tagGPSTimeStamp:
			hours, haveTime = e.degrees(tiff, order) // three rationals, read as h + m/60 + s/3600
		}
	}
	if !haveTime || hours >= 24 {
		return 0, false
	}
	day, err := time.Parse("2006:01:02", date)
	if err != nil {
		return 0, false
	}
	gps := day.Add(time.Duration(math.Round(hours*3600)) * time.Second)
	quarters := math.Round(wall.Sub(gps).Minutes() / 15)
	offset := int(quarters) * 15
	if offset < -maxOffsetMinutes || offset > maxOffsetMinutes {
		return 0, false
	}
	return offset, true
}

// quickTimeDate matches the value of com.apple.quicktime.creationdate: "2023-07-14T12:30:00+0200".
var quickTimeDate = regexp.MustCompile(`(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})`)

// VideoTaken reads the capture time of a QuickTime or MP4 movie that carries com.apple.quicktime.creationdate (iPhones):
// the true instant and the offset where it was filmed. It reports false for movies without the key, which keep the
// `mvhd` time (UTC, no offset).
func VideoTaken(r io.ReadSeeker) (Taken, bool) {
	buf, ok := moovBytes(r)
	if !ok || !bytes.Contains(buf, []byte("com.apple.quicktime.creationdate")) {
		return Taken{}, false
	}
	m := quickTimeDate.FindSubmatch(buf)
	if m == nil {
		return Taken{}, false
	}
	wall, err := time.Parse("2006-01-02T15:04:05", string(m[1]))
	if err != nil {
		return Taken{}, false
	}
	offset := 0
	if string(m[2]) != "Z" {
		var ok bool
		if offset, ok = parseZone(string(m[2])); !ok {
			return Taken{}, false
		}
	}
	utc := wall.Add(-time.Duration(offset) * time.Minute)
	if !plausible(utc) {
		return Taken{}, false
	}
	return Taken{At: utc, Offset: offset, HasOffset: true}, true
}
