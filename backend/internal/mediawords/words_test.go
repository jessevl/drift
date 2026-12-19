// @file words_test.go
// @description Tests the search words of a photo: place, camera and month.
package mediawords

import (
	"strings"
	"testing"

	"drift/internal/places"
)

func TestWords(t *testing.T) {
	ref, ok := places.Locate(38.7223, -9.1393) // Lisbon
	if !ok {
		t.Skip("no place table")
	}
	raw, _ := jsonOf(ref)
	got := Words(`{"place":`+raw+`,"exif":{"camera":"SONY ILCE-7M4"}}`, "2024-06-12 10:00:00.000Z")
	for _, want := range []string{"Lisbon", "Portugal", "SONY ILCE-7M4", "June 2024"} {
		if !strings.Contains(got, want) {
			t.Errorf("Words = %q, missing %q", got, want)
		}
	}
	if Words("", "") != "" || Words("{}", "nonsense") != "" {
		t.Error("nothing known must give no words")
	}
}

func jsonOf(ref places.Ref) (string, error) { return ref.JSON(), nil }
