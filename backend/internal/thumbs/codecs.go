// @file codecs.go
// @description Releases the WebAssembly runtimes of the gen2brain AVIF and HEIC decoders after an idle time. Those packages compile their module on the first decode and keep it for the life of the process (about 25 MB of machine code and tables for libavif); a server that decoded one AVIF would idle that much higher for ever. libwebp needs nothing: its module is Go code (wasm2go). The libde265 decoder in internal/thumbs/hevc releases itself the same way.
// Used by: decode.go, heic.go (HoldCodecs around every decode that may reach gen2brain), internal/importer.
//
// The packages keep the runtime in unexported variables behind a sync.OnceFunc, so this file reaches them with go:linkname
// (the module versions are pinned in go.mod and TestCodecsReleaseAndReload fails if a bump moves the names). A release
// closes the runtime and re-arms the once; it only happens while nothing holds the codecs, and a new hold waits for it.
package thumbs

import (
	"context"
	"sync"
	"time"
	_ "unsafe" // go:linkname

	"github.com/tetratelabs/wazero"

	"drift/internal/memory"
)

//go:linkname avifRuntime github.com/gen2brain/avif.rt
var avifRuntime wazero.Runtime

//go:linkname avifOnce github.com/gen2brain/avif.initOnce
var avifOnce func()

//go:linkname avifInitialize github.com/gen2brain/avif.initialize
func avifInitialize()

//go:linkname heicRuntime github.com/gen2brain/heic.rt
var heicRuntime wazero.Runtime

//go:linkname heicOnce github.com/gen2brain/heic.initWasmOnce
var heicOnce func()

//go:linkname heicInitialize github.com/gen2brain/heic.initialize
func heicInitialize()

// CodecIdleAfter is how long the codecs stay loaded without a decode.
var CodecIdleAfter = 2 * time.Minute

var codecs struct {
	mu    sync.Mutex
	holds int
	used  bool // a decode ran since the last release: there may be something to release
	timer *time.Timer
}

// HoldCodecs marks a decode that may use the gen2brain WebAssembly decoders; call the result when it is done. The
// codecs are not released while any hold is open.
func HoldCodecs() (done func()) {
	codecs.mu.Lock()
	codecs.holds++
	codecs.used = true
	if codecs.timer != nil {
		codecs.timer.Stop()
		codecs.timer = nil
	}
	codecs.mu.Unlock()
	var once sync.Once
	return func() {
		once.Do(func() {
			codecs.mu.Lock()
			defer codecs.mu.Unlock()
			codecs.holds--
			if codecs.holds == 0 && codecs.timer == nil {
				codecs.timer = time.AfterFunc(CodecIdleAfter, ReleaseCodecs)
			}
		})
	}
}

// ReleaseCodecs closes the decoders' runtimes now unless a decode holds them. The next decode compiles them again.
func ReleaseCodecs() {
	codecs.mu.Lock()
	defer codecs.mu.Unlock()
	codecs.timer = nil
	if codecs.holds > 0 || !codecs.used {
		return
	}
	codecs.used = false
	ctx := context.Background()
	released := false
	if avifRuntime != nil {
		_ = avifRuntime.Close(ctx)
		avifRuntime = nil
		avifOnce = sync.OnceFunc(avifInitialize)
		released = true
	}
	if heicRuntime != nil {
		_ = heicRuntime.Close(ctx)
		heicRuntime = nil
		heicOnce = sync.OnceFunc(heicInitialize)
		released = true
	}
	if released {
		memory.ReleaseSoon()
	}
}
