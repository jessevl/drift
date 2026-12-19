//go:build long

// @file long_test.go
// @description Streaming test with a 2 GB generated stream: heap stays under 64 MB. Run with `go test -tags long ./internal/blobs`; CI runs it nightly.
package blobs_test

import (
	"context"
	"io"
	"runtime"
	"sync/atomic"
	"testing"
	"time"
)

// zeroStream yields n bytes of a repeating pattern without allocating them.
type zeroStream struct{ left int64 }

func (z *zeroStream) Read(p []byte) (int, error) {
	if z.left <= 0 {
		return 0, io.EOF
	}
	n := int64(len(p))
	if n > z.left {
		n = z.left
	}
	for i := int64(0); i < n; i++ {
		p[i] = byte(i)
	}
	z.left -= n
	return int(n), nil
}

func TestIngestStreamsTwoGigabytesInBoundedMemory(t *testing.T) {
	e := newEnv(t)
	const size = 2 << 30

	var peak atomic.Uint64
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		var m runtime.MemStats
		for {
			select {
			case <-stop:
				return
			case <-time.After(50 * time.Millisecond):
				runtime.ReadMemStats(&m)
				if m.HeapAlloc > peak.Load() {
					peak.Store(m.HeapAlloc)
				}
			}
		}
	}()

	runtime.GC()
	b, err := e.store.Ingest(context.Background(), e.ws.Id, &zeroStream{left: size}, "application/octet-stream")
	close(stop)
	<-done
	if err != nil {
		t.Fatal(err)
	}
	if b.Size != size {
		t.Fatalf("size = %d", b.Size)
	}
	const limit = 64 << 20
	if peak.Load() > limit {
		t.Fatalf("heap peaked at %d MB, limit %d MB", peak.Load()>>20, limit>>20)
	}
	t.Logf("2 GB ingested, peak heap %d MB", peak.Load()>>20)
}
