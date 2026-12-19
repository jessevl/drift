// @file vectors_internal_test.go
// @description The in-memory vector copy: a copy that missed new vectors still serves searches for a minute (a background run does not make every search reread the table), a copy no search used for ten minutes is dropped, one workspace being read never blocks another's search, and the int8 copy keeps cosines within 0.005 of float32.
package compass

import (
	"math"
	"math/rand"
	"testing"
	"time"
)

func TestVectorCopyServesBrieflyStaleAndIsDroppedWhenIdle(t *testing.T) {
	x := newVectorIndex()
	k := indexKey{"ws", SpaceText}
	now := time.Now()
	sl, _ := x.slotOf(k)
	sl.idx = &spaceIndex{model: "m", loaded: now, used: now, items: []string{"a"}}
	x.bump("ws", SpaceText)
	// Stale by one generation but loaded just now: served without reading the table (a nil app would panic).
	b, err := x.load(nil, "ws", SpaceText, "m")
	if err != nil || len(b.items) != 1 {
		t.Fatalf("load = %v, %v; want the cached copy", b, err)
	}
	x.sweep(now.Add(5 * time.Minute))
	if sl.idx == nil {
		t.Fatal("a copy used five minutes ago was dropped")
	}
	x.sweep(time.Now().Add(idleFor + time.Minute))
	if sl.idx != nil {
		t.Fatal("an idle copy was kept")
	}
}

func TestOneWorkspaceBeingReadDoesNotBlockAnother(t *testing.T) {
	x := newVectorIndex()
	now := time.Now()
	busy, _ := x.slotOf(indexKey{"big", SpaceImage})
	busy.mu.Lock() // as while the big workspace's table is read
	defer busy.mu.Unlock()
	other, _ := x.slotOf(indexKey{"small", SpaceImage})
	other.idx = &spaceIndex{model: "m", loaded: now, used: now, items: []string{"a"}}
	done := make(chan struct{})
	go func() {
		_, _ = x.load(nil, "small", SpaceImage, "m")
		x.sweep(time.Now()) // skips the busy slot instead of waiting for it
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("a search of another workspace waited for the one being read")
	}
}

func TestInt8CopyKeepsTheCosine(t *testing.T) {
	r := rand.New(rand.NewSource(1))
	unit := func(n int) []float32 {
		v := make([]float32, n)
		var sq float64
		for i := range v {
			v[i] = float32(r.NormFloat64())
			sq += float64(v[i]) * float64(v[i])
		}
		for i := range v {
			v[i] /= float32(math.Sqrt(sq))
		}
		return v
	}
	for _, dims := range []int{384, 768} {
		b := &spaceIndex{dims: dims}
		var vecs [][]float32
		for i := 0; i < 200; i++ {
			v := unit(dims)
			vecs = append(vecs, v)
			b.add(string(rune('a'+i%26))+string(rune('0'+i/26)), "", decodeHalf(encodeHalf(v), nil))
		}
		q := unit(dims)
		hits := b.nearest(q, -1, 200)
		if len(hits) != 200 {
			t.Fatalf("%d hits", len(hits))
		}
		byItem := map[string]float32{}
		for _, h := range hits {
			byItem[h.Item] = h.Score
		}
		for i, v := range vecs {
			var want float32
			for j := range v {
				want += v[j] * q[j]
			}
			if got := byItem[b.items[i]]; math.Abs(float64(got-want)) > 0.005 {
				t.Fatalf("%d dims: cosine %v, want %v", dims, got, want)
			}
		}
		if got := len(b.data); got != 200*dims {
			t.Fatalf("%d bytes for 200 vectors of %d", got, dims)
		}
	}
}

func TestNearestKeepsOnlyWhatStandsOut(t *testing.T) {
	// 100 one-dimensional "chunks": 99 crowd around 0.8, one stands at 0.9.
	b := &spaceIndex{dims: 1}
	for i := 0; i < 99; i++ {
		b.add(string(rune('a'+i%26))+string(rune('0'+i/26)), "", []float32{0.79 + float32(i%3)*0.01})
	}
	b.add("top", "", []float32{0.9})
	if hits := b.nearest([]float32{1}, 0.7, 10); len(hits) != 10 {
		t.Fatalf("floor only: %d hits, want the limit", len(hits))
	}
	hits := b.nearest([]float32{1}, 0.7, 10, 3.2)
	if len(hits) != 1 || hits[0].Item != "top" {
		t.Fatalf("with z: %+v, want only the one that stands out", hits)
	}
}
