// @file modified_test.go
// @description The modified time of a zip entry as a capture date: the packing computer's wall clock, and nothing for an entry without one.
package archive

import (
	"testing"
	"time"
)

func TestEntryModifiedIsTheWallClock(t *testing.T) {
	at := time.Date(2023, 7, 14, 0, 30, 15, 0, time.FixedZone("", 2*3600))
	if got := entryModified(at); !got.Equal(time.Date(2023, 7, 14, 0, 30, 15, 0, time.UTC)) {
		t.Errorf("entryModified = %v, want the same clock labelled UTC", got)
	}
	for _, none := range []time.Time{{}, time.Date(1979, 11, 30, 0, 0, 0, 0, time.UTC), time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC)} {
		if got := entryModified(none); !got.IsZero() {
			t.Errorf("entryModified(%v) = %v, want none", none, got)
		}
	}
}
