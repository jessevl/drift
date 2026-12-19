// @file decode_codecs_test.go
// @description The gen2brain decoders can be released and compiled again, and are not released while a decode holds them.
// Used by: go test.
package thumbs

import (
	"bytes"
	"image"
	"os"
	"testing"
)

func TestCodecsReleaseAndReload(t *testing.T) {
	data, err := os.ReadFile("testdata/heic/oriented.avif")
	if err != nil {
		t.Fatal(err)
	}
	decode := func() {
		t.Helper()
		done := HoldCodecs()
		defer done()
		if _, _, err := image.Decode(bytes.NewReader(data)); err != nil {
			t.Fatalf("decode: %v", err)
		}
	}
	decode()
	if avifRuntime == nil {
		t.Fatal("the AVIF runtime was not started by a decode")
	}
	done := HoldCodecs()
	ReleaseCodecs()
	if avifRuntime == nil {
		t.Error("released while a decode held the codecs")
	}
	done()
	ReleaseCodecs()
	if avifRuntime != nil {
		t.Error("the AVIF runtime stayed after a release")
	}
	decode() // compiled again
	if avifRuntime == nil {
		t.Error("the AVIF runtime did not come back")
	}
	ReleaseCodecs()
}
