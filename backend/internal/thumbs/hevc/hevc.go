// @file hevc.go
// @description HEVC still-image decoding with libde265 compiled to WebAssembly (hevc.wasm.gz, built by
// scripts/wasm/build-hevc.sh) on wazero: one coded image in, its Y, Cb and Cr planes at their native bit depth out.
// Used by: internal/thumbs (heic.go).
//
// Cost control: the module is compiled on the first decode, not at start-up, and everything (instances, compiled
// code, the runtime) is released after IdleAfter without a decode. At most MaxConcurrent decodes run at once, each in
// its own instance; an instance whose memory grew past keepPages is closed after use instead of being kept, so a large
// single-frame photo does not leave its memory behind. The caller writes the coded bytes straight into the module's
// memory and reads the planes in place, so the only copies are the ones the codec itself makes.
package hevc

import (
	"bytes"
	"compress/gzip"
	"context"
	_ "embed"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/api"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
)

//go:embed hevc.wasm.gz
var wasmGz []byte

// ErrDecode means libde265 rejected the bitstream.
var ErrDecode = errors.New("hevc: decode failed")

const (
	// MaxConcurrent bounds the decodes (and instances) running at once.
	MaxConcurrent = 2
	// memoryLimitPages caps one instance at 1 GiB (64 KiB pages): an 8K 16-bit frame and its reference fits.
	memoryLimitPages = 16384
	// keepPages is the memory an idle instance may keep (64 MiB): enough for 512-pixel grid tiles and small frames.
	keepPages = 1024
	infoWords = 15
)

// IdleAfter is how long the compiled module outlives its last decode.
var IdleAfter = 2 * time.Minute

// Picture is a decoded image. The planes are views into the module's memory, valid only inside the callback.
type Picture struct {
	Width, Height int
	// Chroma is 0 for monochrome, 1 for 4:2:0, 2 for 4:2:2, 3 for 4:4:4.
	Chroma       int
	BitsY, BitsC int
	// Samples are bytes at 8 bits, little-endian uint16 above. Strides are in bytes.
	Y, Cb, Cr        []byte
	StrideY, StrideC int
	// The colour description in the sequence parameter set (VUI), as H.273 code points; 2 means unspecified.
	FullRange                   bool
	Primaries, Transfer, Matrix int
}

type instance struct {
	mod                     api.Module
	malloc, free, decode, r api.Function
}

// runtimeState is the lazily built runtime and its idle instances.
type runtimeState struct {
	mu       sync.Mutex
	rt       wazero.Runtime
	compiled wazero.CompiledModule
	idle     []*instance
	busy     int
	timer    *time.Timer
	compiles int // for tests: how often the module was compiled
}

var state runtimeState

var slots = make(chan struct{}, MaxConcurrent)

// Decode decodes one coded image. params are the parameter-set NAL units (from hvcC), data the image's NAL units
// with length prefixes of nalLen bytes, size bytes in all, written by fill into the slice it is given. fn receives
// the picture.
func Decode(ctx context.Context, params [][]byte, nalLen int, size int64, fill func([]byte) error, fn func(*Picture) error) error {
	if nalLen < 1 || nalLen > 4 || size < 0 {
		return fmt.Errorf("%w: bad input", ErrDecode)
	}
	total := size
	for _, p := range params {
		total += int64(nalLen + len(p))
	}
	if total > memoryLimitPages*65536/2 {
		return fmt.Errorf("%w: %d bytes of coded data", ErrDecode, total)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case slots <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-slots }()

	inst, err := acquire()
	if err != nil {
		return err
	}
	keep := false
	defer func() { release(inst, keep) }()

	res, err := inst.malloc.Call(ctx, uint64(total)+infoWords*4)
	if err != nil || res[0] == 0 {
		return fmt.Errorf("%w: out of memory for %d bytes", ErrDecode, total)
	}
	in := uint32(res[0])
	mem := inst.mod.Memory()
	buf, ok := mem.Read(in, uint32(total))
	if !ok {
		return fmt.Errorf("%w: memory", ErrDecode)
	}
	at := 0
	for _, p := range params {
		putLength(buf[at:], nalLen, len(p))
		at += nalLen + copy(buf[at+nalLen:], p)
	}
	if err := fill(buf[at:]); err != nil {
		return err
	}
	info := in + uint32(total)
	res, err = inst.decode.Call(ctx, uint64(in), uint64(total), uint64(nalLen), uint64(info))
	if err != nil {
		return fmt.Errorf("%w: %v", ErrDecode, err)
	}
	if int32(res[0]) != 0 {
		keep = true // a clean rejection leaves the instance usable
		return fmt.Errorf("%w: libde265 status %d", ErrDecode, int32(res[0]))
	}
	pic, err := picture(mem, info)
	if err != nil {
		return err
	}
	if err := fn(pic); err != nil {
		keep = true
		return err
	}
	if _, err := inst.free.Call(ctx, uint64(in)); err != nil {
		return fmt.Errorf("%w: %v", ErrDecode, err)
	}
	if _, err := inst.r.Call(ctx); err != nil {
		return fmt.Errorf("%w: %v", ErrDecode, err)
	}
	keep = true
	return nil
}

func putLength(b []byte, size, n int) {
	for i := size - 1; i >= 0; i-- {
		b[i] = byte(n)
		n >>= 8
	}
}

// picture reads the info words the shim wrote and maps the planes.
func picture(mem api.Memory, at uint32) (*Picture, error) {
	raw, ok := mem.Read(at, infoWords*4)
	if !ok {
		return nil, fmt.Errorf("%w: info", ErrDecode)
	}
	w := func(i int) int { return int(binary.LittleEndian.Uint32(raw[i*4:])) }
	p := &Picture{Width: w(0), Height: w(1), Chroma: w(2), BitsY: w(3), BitsC: w(4), StrideY: w(6), StrideC: w(8),
		FullRange: w(11) != 0, Primaries: w(12), Transfer: w(13), Matrix: w(14)}
	if p.Width <= 0 || p.Height <= 0 || p.BitsY < 8 || p.BitsY > 16 || p.BitsC < 8 || p.BitsC > 16 || p.Chroma > 3 {
		return nil, fmt.Errorf("%w: picture %d×%d, %d/%d bits", ErrDecode, p.Width, p.Height, p.BitsY, p.BitsC)
	}
	plane := func(ptr, stride, rows int) ([]byte, bool) {
		if ptr == 0 || stride <= 0 {
			return nil, false
		}
		return mem.Read(uint32(ptr), uint32(stride*rows))
	}
	if p.Y, ok = plane(w(5), p.StrideY, p.Height); !ok {
		return nil, fmt.Errorf("%w: luma plane", ErrDecode)
	}
	if p.Chroma != 0 {
		rows := p.Height
		if p.Chroma == 1 {
			rows = (p.Height + 1) / 2
		}
		var okCb, okCr bool
		p.Cb, okCb = plane(w(7), p.StrideC, rows)
		p.Cr, okCr = plane(w(9), w(10), rows)
		if !okCb || !okCr {
			return nil, fmt.Errorf("%w: chroma planes", ErrDecode)
		}
	}
	return p, nil
}

func acquire() (*instance, error) {
	state.mu.Lock()
	defer state.mu.Unlock()
	if state.timer != nil {
		state.timer.Stop()
		state.timer = nil
	}
	if state.rt == nil {
		// No WithCloseOnContextDone: its checks in every loop made decoding five times slower. A decode is one image
		// (tens of milliseconds for a grid tile); the caller checks its context between them.
		rt := wazero.NewRuntimeWithConfig(context.Background(), wazero.NewRuntimeConfig().WithMemoryLimitPages(memoryLimitPages))
		if _, err := wasi_snapshot_preview1.Instantiate(context.Background(), rt); err != nil {
			rt.Close(context.Background())
			return nil, fmt.Errorf("hevc: wasi: %w", err)
		}
		zr, err := gzip.NewReader(bytes.NewReader(wasmGz))
		if err != nil {
			rt.Close(context.Background())
			return nil, fmt.Errorf("hevc: module: %w", err)
		}
		code, err := io.ReadAll(zr)
		if err != nil {
			rt.Close(context.Background())
			return nil, fmt.Errorf("hevc: module: %w", err)
		}
		compiled, err := rt.CompileModule(context.Background(), code)
		if err != nil {
			rt.Close(context.Background())
			return nil, fmt.Errorf("hevc: compile: %w", err)
		}
		state.rt, state.compiled = rt, compiled
		state.compiles++
	}
	state.busy++
	if n := len(state.idle); n > 0 {
		inst := state.idle[n-1]
		state.idle = state.idle[:n-1]
		return inst, nil
	}
	// Instances are anonymous so several can live in one runtime; _initialize sets up the reactor's C runtime.
	mod, err := state.rt.InstantiateModule(context.Background(), state.compiled,
		wazero.NewModuleConfig().WithName("").WithStartFunctions("_initialize"))
	if err != nil {
		state.busy--
		state.idleLocked()
		return nil, fmt.Errorf("hevc: instantiate: %w", err)
	}
	return &instance{mod: mod, malloc: mod.ExportedFunction("hevc_malloc"), free: mod.ExportedFunction("hevc_free"),
		decode: mod.ExportedFunction("hevc_decode"), r: mod.ExportedFunction("hevc_release")}, nil
}

func release(inst *instance, keep bool) {
	state.mu.Lock()
	defer state.mu.Unlock()
	state.busy--
	if keep && inst.mod.Memory().Size() <= keepPages*65536 && len(state.idle) < MaxConcurrent {
		state.idle = append(state.idle, inst)
	} else {
		inst.mod.Close(context.Background())
	}
	state.idleLocked()
}

// idleLocked arms the release of everything once no decode is running. Called with s.mu held.
func (s *runtimeState) idleLocked() {
	if s.busy > 0 || s.rt == nil {
		return
	}
	if s.timer != nil {
		s.timer.Stop()
	}
	s.timer = time.AfterFunc(IdleAfter, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.busy > 0 || s.rt == nil {
			return
		}
		s.closeLocked()
	})
}

// closeLocked closes the instances, the compiled module and the runtime.
func (s *runtimeState) closeLocked() {
	ctx := context.Background()
	for _, inst := range s.idle {
		inst.mod.Close(ctx)
	}
	s.idle = nil
	s.rt.Close(ctx) // also releases the compiled module
	s.rt, s.compiled, s.timer = nil, nil, nil
}
