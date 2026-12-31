// @file namedate.go
// @description The capture date a file name carries: screenshots, chat pictures (WhatsApp, Telegram, Signal) and phone cameras write it there, and it is all that is left when the app stripped the metadata or never wrote any.
// Used by: extract.go (a file without a date of its own), backfill_dates.go (photos already in the library), internal/uploads (the date a photo starts with).
//
// Only year-first dates count: "03-04-2023" is March or April depending on who named the file. A date alone is not
// proof of the time, so NameDate says whether a clock came with it.
package extract

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

// NameDate is the date found in a file name: a wall clock labelled UTC, like an EXIF date without an offset.
type NameDate struct {
	At time.Time
	// HasClock is false when the name holds only a day; At is then noon, which stays on that day in every sort and zone.
	HasClock bool
}

var (
	// "Screenshot 2023-07-14 at 9.30.15 AM", "Schermafbeelding 2023-07-14 om 09.30.15", "photo_2023-07-14_09-30-15",
	// "PHOTO-2023-07-14-09-30-15", "signal-2023-07-14-093015". The words between day and clock are in any language.
	separatedDate = regexp.MustCompile(`(?:^|[^0-9])(\d{4})[-._](\d{2})[-._](\d{2})(?:[^0-9]{1,8}(\d{1,2})[-.:_]?(\d{2})[-.:_]?(\d{2})(?:[\s\x{a0}\x{202f}]*([AaPp])\.?[Mm])?)?(?:[^0-9]|$)`)
	// "IMG_20230714_093015", "Screenshot_20230714-093015_Chrome", "PXL_20230714_093015123", "IMG20230714093015".
	compactClock = regexp.MustCompile(`(?:^|[^0-9])(\d{4})(\d{2})(\d{2})[-_ T]?(\d{2})(\d{2})(\d{2})\d{0,3}(?:[^0-9]|$)`)
	// "IMG-20230714-WA0012": eight digits that stand alone, so a hash or a serial number is not read as a day.
	compactDay = regexp.MustCompile(`(?:^|[^0-9A-Za-z])(\d{4})(\d{2})(\d{2})(?:[^0-9A-Za-z]|$)`)
	// "FB_IMG_1689327015123", "mmexport1689327015123", "1689327015123": Unix milliseconds.
	unixMillis = regexp.MustCompile(`^(?:FB_IMG_|mmexport)?(1\d{12})(?:[^0-9]|$)`)
	// WhatsApp numbers the pictures of a day; the number keeps them in order when the clock is unknown.
	whatsAppNumber = regexp.MustCompile(`-WA(\d{4})(?:[^0-9]|$)`)
)

// ParseNameDate returns the date in a file name; false when it holds none that a photo could have.
func ParseNameDate(name string) (NameDate, bool) {
	if m := separatedDate.FindStringSubmatch(name); m != nil {
		if m[4] != "" {
			if at, ok := nameClock(m[1], m[2], m[3], m[4], m[5], m[6], m[7]); ok {
				return NameDate{At: at, HasClock: true}, true
			}
		}
		if at, ok := nameDay(m[1], m[2], m[3]); ok {
			return NameDate{At: at}, true
		}
	}
	if m := compactClock.FindStringSubmatch(name); m != nil {
		if at, ok := nameClock(m[1], m[2], m[3], m[4], m[5], m[6], ""); ok {
			return NameDate{At: at, HasClock: true}, true
		}
	}
	if m := compactDay.FindStringSubmatch(name); m != nil {
		if at, ok := nameDay(m[1], m[2], m[3]); ok {
			if wa := whatsAppNumber.FindStringSubmatch(name); wa != nil {
				n, _ := strconv.Atoi(wa[1])
				at = at.Add(time.Duration(n) * time.Millisecond)
			}
			return NameDate{At: at}, true
		}
	}
	if m := unixMillis.FindStringSubmatch(name); m != nil {
		ms, _ := strconv.ParseInt(m[1], 10, 64)
		if at := time.UnixMilli(ms).UTC(); plausible(at) {
			return NameDate{At: at, HasClock: true}, true
		}
	}
	return NameDate{}, false
}

// nameClock builds a time from its digits, refusing impossible ones (month 13, 25 o'clock); half is "a", "p" or "".
func nameClock(year, month, day, hour, minute, second, half string) (time.Time, bool) {
	h, _ := strconv.Atoi(hour)
	if half != "" {
		if h < 1 || h > 12 {
			return time.Time{}, false
		}
		h %= 12
		if strings.EqualFold(half, "p") {
			h += 12
		}
	}
	mi, _ := strconv.Atoi(minute)
	s, _ := strconv.Atoi(second)
	date, err := time.Parse("2006-01-02", year+"-"+month+"-"+day)
	if err != nil || h > 23 || mi > 59 || s > 59 {
		return time.Time{}, false
	}
	at := date.Add(time.Duration(h)*time.Hour + time.Duration(mi)*time.Minute + time.Duration(s)*time.Second)
	return at, plausible(at)
}

// nameDay is noon of the day.
func nameDay(year, month, day string) (time.Time, bool) {
	return nameClock(year, month, day, "12", "00", "00", "")
}

// StartDate is the date a photo or video starts with until its metadata has been read: the one in its name, else the
// modified time its sender gave; the zero time when there is neither. Reading the metadata is a queued job, and in a
// big upload it takes hours before the last file has its turn.
func StartDate(name string, modified time.Time) time.Time {
	if at := dateFromName(name, modified); !at.IsZero() {
		return at
	}
	return modified
}

// dateFromName returns the capture date to take from the name of a file whose metadata has none, given the date the
// item has now (the uploader's modified time or the upload time); the zero time keeps that. A day alone does not
// replace a time that already falls on it.
func dateFromName(name string, current time.Time) time.Time {
	d, ok := ParseNameDate(name)
	if !ok {
		return time.Time{}
	}
	if !d.HasClock && !current.IsZero() && current.Sub(d.At).Abs() <= 24*time.Hour {
		return time.Time{}
	}
	return d.At
}
