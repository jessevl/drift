// @file hevc_test.go
// @description The HEVC WebAssembly module: the embedded build matches its recorded hash, a 10-bit tile decodes at its
// native depth, garbage is rejected without breaking the instance, and the module is released when idle.
package hevc

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"drift/internal/thumbs/heif"
)

func TestEmbeddedModuleMatchesRecordedHash(t *testing.T) {
	zr, err := gzip.NewReader(bytes.NewReader(wasmGz))
	if err != nil {
		t.Fatal(err)
	}
	code, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	recorded, err := os.ReadFile("hevc.wasm.sha256")
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(code)
	if got, want := hex.EncodeToString(sum[:]), strings.Fields(string(recorded))[0]; got != want {
		t.Errorf("hevc.wasm.gz holds %s, hevc.wasm.sha256 says %s: rebuild with scripts/wasm/build-hevc.sh", got, want)
	}
}

// tile returns the parameter sets and the first tile of a fixture.
func tile(t *testing.T, name string) ([][]byte, int, []byte) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "testdata", "heic", name))
	if err != nil {
		t.Fatal(err)
	}
	img, err := heif.Parse(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	params, n, err := heif.HEVCConfig(img.Config)
	if err != nil {
		t.Fatal(err)
	}
	e := img.Tiles[0].Extents[0]
	return params, n, data[e.Offset : e.Offset+e.Length]
}

func decode(t *testing.T, params [][]byte, n int, coded []byte) (*Picture, error) {
	t.Helper()
	var got Picture
	err := Decode(context.Background(), params, n, int64(len(coded)), func(b []byte) error {
		copy(b, coded)
		return nil
	}, func(p *Picture) error {
		got = *p
		got.Y, got.Cb, got.Cr = append([]byte(nil), p.Y...), append([]byte(nil), p.Cb...), append([]byte(nil), p.Cr...)
		return nil
	})
	return &got, err
}

func TestTenBitTileDecodesAtItsDepth(t *testing.T) {
	params, n, coded := tile(t, "pq.heic")
	p, err := decode(t, params, n, coded)
	if err != nil {
		t.Fatal(err)
	}
	if p.Width != 64 || p.Height != 64 || p.Chroma != 1 || p.BitsY != 10 || p.BitsC != 10 {
		t.Fatalf("picture %dx%d chroma %d bits %d/%d", p.Width, p.Height, p.Chroma, p.BitsY, p.BitsC)
	}
	if len(p.Y) != p.StrideY*64 || len(p.Cb) != p.StrideC*32 || p.StrideY < 128 {
		t.Errorf("planes %d/%d bytes, strides %d/%d", len(p.Y), len(p.Cb), p.StrideY, p.StrideC)
	}
	// The top-left patch is PQ black, the fourth column 1000 cd/m² (code ≈ 0.75 of 1023, full range).
	y := func(x, row int) int { return int(p.Y[row*p.StrideY+2*x]) | int(p.Y[row*p.StrideY+2*x+1])<<8 }
	if v := y(4, 4); v > 8 {
		t.Errorf("black luma %d", v)
	}
	if v := y(56, 4); v < 750 || v > 790 {
		t.Errorf("1000 cd/m² luma %d, want about 769", v)
	}
}

func TestGarbageIsRejectedAndTheModuleStaysUsable(t *testing.T) {
	params, n, coded := tile(t, "grid.heic")
	broken := bytes.Repeat([]byte{0, 0, 0, 8, 0x26, 0x01, 0xAF, 0x00, 0xFF, 0x13, 0x77, 0x42}, 20)
	if _, err := decode(t, params, n, broken); !errors.Is(err, ErrDecode) {
		t.Errorf("garbage: err = %v, want ErrDecode", err)
	}
	if _, err := decode(t, nil, n, []byte{0, 0, 0, 200, 1}); !errors.Is(err, ErrDecode) {
		t.Errorf("a NAL longer than the data: err = %v, want ErrDecode", err)
	}
	if p, err := decode(t, params, n, coded); err != nil || p.Width != 64 {
		t.Errorf("after the garbage: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := Decode(ctx, params, n, 1, func([]byte) error { return nil }, func(*Picture) error { return nil }); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled: err = %v", err)
	}
}

func TestModuleIsReleasedWhenIdle(t *testing.T) {
	old := IdleAfter
	IdleAfter = 20 * time.Millisecond
	defer func() { IdleAfter = old }()
	params, n, coded := tile(t, "grid.heic")
	if _, err := decode(t, params, n, coded); err != nil {
		t.Fatal(err)
	}
	state.mu.Lock()
	compiles := state.compiles
	state.mu.Unlock()
	deadline := time.Now().Add(5 * time.Second)
	for {
		state.mu.Lock()
		released := state.rt == nil && len(state.idle) == 0
		state.mu.Unlock()
		if released {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the module was not released")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if _, err := decode(t, params, n, coded); err != nil {
		t.Fatal(err)
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.compiles != compiles+1 {
		t.Errorf("compiled %d times, want one more after the release", state.compiles-compiles)
	}
}
