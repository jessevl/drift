// @file vectors.go
// @description Vectors Drift keeps for search by meaning (text space) and by picture (image space): stored as float16 in `ai_vectors` with the model that made them, marked done per item in `ai_done`, and searched by brute force over an in-memory copy per workspace and space that is rebuilt when a search finds it stale (at most once a minute after new vectors, so a background run storing vectors does not make every search reread the table; at once after a trash, restore or purge) and dropped after ten minutes without a search, so an idle server holds none. Vectors are unit length, so the dot product is the cosine.
//
// Memory budget: the copy holds each vector as int8 with one float32 scale per vector (the largest component maps to
// 127; the cosine moves by about 0.001, far below the match rules' margins), so a 768-dimension photo vector takes
// about 0.8 KB and a 384-dimension text chunk about 0.4 KB: 100,000 photos are about 80 MB, a quarter of float32 and
// within the 192 MiB soft limit (internal/memory). The table is streamed into the copy, never read whole. Each
// workspace and space loads under its own lock, so a large workspace being read never blocks another's search.
// Used by: backlog.go (storing), search.go (searching), the faces analyser's image vectors (StoreImageVector).
package compass

import (
	"encoding/binary"
	"fmt"
	"math"
	"sort"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// The two spaces.
const (
	SpaceText  = "text"
	SpaceImage = "image"
)

// encodeHalf stores a vector as little-endian float16.
func encodeHalf(v []float32) []byte {
	out := make([]byte, 2*len(v))
	for i, f := range v {
		binary.LittleEndian.PutUint16(out[2*i:], toHalf(f))
	}
	return out
}

// decodeHalf reads a float16 vector into dst (grown as needed).
func decodeHalf(b []byte, dst []float32) []float32 {
	n := len(b) / 2
	for i := 0; i < n; i++ {
		dst = append(dst, fromHalf(binary.LittleEndian.Uint16(b[2*i:])))
	}
	return dst
}

// toHalf rounds a float32 to IEEE 754 half precision (vectors are unit length, so no value nears the half range limits).
func toHalf(f float32) uint16 {
	b := math.Float32bits(f)
	sign := uint16(b>>16) & 0x8000
	exp := int((b>>23)&0xff) - 127 + 15
	mant := b & 0x7fffff
	switch {
	case exp <= 0:
		if exp < -10 {
			return sign
		}
		mant |= 0x800000
		shift := uint(14 - exp)
		h := uint16(mant >> shift)
		if (mant>>(shift-1))&1 == 1 {
			h++
		}
		return sign | h
	case exp >= 31:
		return sign | 0x7c00
	}
	h := sign | uint16(exp)<<10 | uint16(mant>>13)
	if mant&0x1000 != 0 {
		h++
	}
	return h
}

func fromHalf(h uint16) float32 {
	sign := uint32(h&0x8000) << 16
	exp := uint32(h>>10) & 0x1f
	mant := uint32(h & 0x3ff)
	switch {
	case exp == 0:
		if mant == 0 {
			return math.Float32frombits(sign)
		}
		for mant&0x400 == 0 {
			mant <<= 1
			exp--
		}
		exp++
		mant &= 0x3ff
	case exp == 31:
		return math.Float32frombits(sign | 0x7f800000 | mant<<13)
	}
	return math.Float32frombits(sign | (exp+127-15)<<23 | mant<<13)
}

// Chunk is one embedded piece of an item: its number, the words to show for it and its vector.
type Chunk struct {
	N       int
	Snippet string
	Vec     []float32
}

// storeVectors replaces an item's vectors in a space and marks it done at stamp with model.
func (s *Service) storeVectors(workspace, item, space, model, stamp string, chunks []Chunk) error {
	err := s.App.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery(`DELETE FROM ai_vectors WHERE item = {:item} AND space = {:space}`).
			Bind(dbx.Params{"item": item, "space": space}).Execute(); err != nil {
			return err
		}
		for _, c := range chunks {
			if _, err := tx.DB().NewQuery(`INSERT INTO ai_vectors (workspace, item, space, chunk, model, snippet, vec) VALUES ({:ws}, {:item}, {:space}, {:n}, {:model}, {:snippet}, {:vec})`).
				Bind(dbx.Params{"ws": workspace, "item": item, "space": space, "n": c.N, "model": model, "snippet": c.Snippet, "vec": encodeHalf(c.Vec)}).Execute(); err != nil {
				return err
			}
		}
		if err := ClearFailure(tx, item, space); err != nil {
			return err
		}
		_, err := tx.DB().NewQuery(`INSERT INTO ai_done (item, space, workspace, stamp, model) VALUES ({:item}, {:space}, {:ws}, {:stamp}, {:model})
			ON CONFLICT(item, space) DO UPDATE SET workspace = excluded.workspace, stamp = excluded.stamp, model = excluded.model`).
			Bind(dbx.Params{"item": item, "space": space, "ws": workspace, "stamp": stamp, "model": model}).Execute()
		return err
	})
	if err != nil {
		return fmt.Errorf("store %s vectors of %s: %w", space, item, err)
	}
	s.index.bump(workspace, space)
	return nil
}

// StoreImageVector keeps the image-space vector the faces analysis brought along (one Compass call for both).
func (s *Service) StoreImageVector(workspace, item, version, model string, vec []float32) error {
	if s == nil || len(vec) == 0 {
		return nil
	}
	return s.storeVectors(workspace, item, SpaceImage, model, version, []Chunk{{Vec: vec}})
}

type indexKey struct{ workspace, space string }

// spaceIndex is the in-memory copy of one workspace's vectors in one space: row i is data[i*dims:(i+1)*dims] times
// scale[i]. It is not changed once built (used is written under its slot's lock).
type spaceIndex struct {
	gen    generation
	model  string
	dims   int
	items  []string
	snips  []string
	data   []int8
	scale  []float32
	loaded time.Time
	used   time.Time
}

// add quantises one vector into the copy.
func (b *spaceIndex) add(item, snippet string, v []float32) {
	var top float32
	for _, f := range v {
		top = max(top, float32(math.Abs(float64(f))))
	}
	scale := top / 127
	for _, f := range v {
		q := int8(0)
		if scale > 0 {
			q = int8(math.Round(float64(f / scale)))
		}
		b.data = append(b.data, q)
	}
	b.items, b.snips, b.scale = append(b.items, item), append(b.snips, snippet), append(b.scale, scale)
}

// generation counts the changes of a workspace's space: soft ones (new vectors, which a copy may miss for staleFor) and
// hard ones (items trashed, restored or purged, which the next search must see).
type generation struct{ soft, hard int }

// staleFor is how long a copy that missed some new vectors still serves searches; idleFor is when an unused copy is dropped.
const (
	staleFor = time.Minute
	idleFor  = 10 * time.Minute
)

// slot holds one workspace's copy of one space; its lock is held while that copy is read from the table.
type slot struct {
	mu  sync.Mutex
	idx *spaceIndex
}

type vectorIndex struct {
	// mu guards the maps only; it is never held while the table is read.
	mu    sync.Mutex
	gens  map[indexKey]generation
	slots map[indexKey]*slot
}

func newVectorIndex() *vectorIndex {
	return &vectorIndex{gens: map[indexKey]generation{}, slots: map[indexKey]*slot{}}
}

// bump marks the copy of a workspace's space stale: new vectors, which a search may miss for up to staleFor.
func (x *vectorIndex) bump(workspace, space string) {
	x.mu.Lock()
	g := x.gens[indexKey{workspace, space}]
	g.soft++
	x.gens[indexKey{workspace, space}] = g
	x.mu.Unlock()
}

// drop marks the copy of a workspace's space out of date at once: the next search reads the table again.
func (x *vectorIndex) drop(workspace, space string) {
	x.mu.Lock()
	g := x.gens[indexKey{workspace, space}]
	g.hard++
	x.gens[indexKey{workspace, space}] = g
	x.mu.Unlock()
}

// slotOf returns the key's slot (made on first use) and its current generation.
func (x *vectorIndex) slotOf(k indexKey) (*slot, generation) {
	x.mu.Lock()
	defer x.mu.Unlock()
	sl := x.slots[k]
	if sl == nil {
		sl = &slot{}
		x.slots[k] = sl
	}
	return sl, x.gens[k]
}

// load returns a current copy, reading the table again when the copy is stale or of another model. Vectors of items in
// the trash are left out (a trash, restore or purge bumps the generation).
func (x *vectorIndex) load(app core.App, workspace, space, model string) (*spaceIndex, error) {
	sl, gen := x.slotOf(indexKey{workspace, space})
	sl.mu.Lock()
	defer sl.mu.Unlock()
	now := time.Now()
	if b := sl.idx; b != nil && b.model == model && (b.gen == gen || (b.gen.hard == gen.hard && now.Sub(b.loaded) < staleFor)) {
		b.used = now
		return b, nil
	}
	params := dbx.Params{"ws": workspace, "space": space, "model": model}
	from := ` FROM ai_vectors v JOIN items i ON i.id = v.item WHERE v.workspace = {:ws} AND v.space = {:space} AND v.model = {:model} AND i.deleted = ''`
	var n int
	if err := app.DB().NewQuery(`SELECT COUNT(*)` + from).Bind(params).Row(&n); err != nil {
		return nil, fmt.Errorf("count %s vectors: %w", space, err)
	}
	rows, err := app.DB().NewQuery(`SELECT v.item, v.snippet, v.vec` + from).Bind(params).Rows()
	if err != nil {
		return nil, fmt.Errorf("load %s vectors: %w", space, err)
	}
	defer rows.Close()
	b := &spaceIndex{gen: gen, model: model, loaded: now, used: now}
	var buf []float32
	for rows.Next() {
		var item, snippet string
		var vec []byte
		if err := rows.Scan(&item, &snippet, &vec); err != nil {
			return nil, fmt.Errorf("load %s vectors: %w", space, err)
		}
		d := len(vec) / 2
		if b.dims == 0 && d > 0 {
			b.dims = d
			b.items, b.snips, b.scale = make([]string, 0, n), make([]string, 0, n), make([]float32, 0, n)
			b.data = make([]int8, 0, n*d)
		}
		if d != b.dims || d == 0 {
			continue
		}
		buf = decodeHalf(vec, buf[:0])
		b.add(item, snippet, buf)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("load %s vectors: %w", space, err)
	}
	sl.idx = b
	return b, nil
}

// sweep drops the copies no search used lately (a copy being read now is left for the next sweep).
func (x *vectorIndex) sweep(now time.Time) {
	x.mu.Lock()
	slots := make([]*slot, 0, len(x.slots))
	for _, sl := range x.slots {
		slots = append(slots, sl)
	}
	x.mu.Unlock()
	for _, sl := range slots {
		if !sl.mu.TryLock() {
			continue
		}
		if sl.idx != nil && now.Sub(sl.idx.used) > idleFor {
			sl.idx = nil
		}
		sl.mu.Unlock()
	}
}

// StaleWorkspace marks both of a workspace's copies out of date: items were trashed, restored or purged, and the next
// search must neither find nor count them.
func (s *Service) StaleWorkspace(workspace string) {
	if s == nil {
		return
	}
	s.index.drop(workspace, SpaceText)
	s.index.drop(workspace, SpaceImage)
}

// Hit is an item a vector search found: its best chunk's score and words.
type Hit struct {
	Item    string
	Score   float32
	Snippet string
}

// zSample is the fewest chunks whose spread the z rule of nearest trusts.
const zSample = 50

// nearest returns the items whose best chunk scores at least min, best first, at most limit. With z > 0 the floor is
// also raised to z standard deviations above the mean score of all chunks for this query: e5's scores crowd into a
// narrow band whose height changes from query to query, so only what stands out from the rest is a match. A workspace
// with fewer than zSample chunks has too few for a spread, and only min applies.
func (b *spaceIndex) nearest(q []float32, min float32, limit int, z ...float32) []Hit {
	if b.dims == 0 || len(q) != b.dims {
		return nil
	}
	dots := make([]float32, len(b.items))
	var sum, sq float64
	for i := range b.items {
		row := b.data[i*b.dims : (i+1)*b.dims]
		var dot float32
		for j, v := range row {
			dot += float32(v) * q[j]
		}
		dot *= b.scale[i]
		dots[i] = dot
		sum += float64(dot)
		sq += float64(dot) * float64(dot)
	}
	if len(z) > 0 && z[0] > 0 && len(dots) >= zSample {
		mean := sum / float64(len(dots))
		sd := math.Sqrt(math.Max(0, sq/float64(len(dots))-mean*mean))
		if f := float32(mean + float64(z[0])*sd); f > min {
			min = f
		}
	}
	best := map[string]int{}
	var hits []Hit
	for i, dot := range dots {
		if dot < min {
			continue
		}
		if at, ok := best[b.items[i]]; ok {
			if dot > hits[at].Score {
				hits[at].Score, hits[at].Snippet = dot, b.snips[i]
			}
			continue
		}
		best[b.items[i]] = len(hits)
		hits = append(hits, Hit{Item: b.items[i], Score: dot, Snippet: b.snips[i]})
	}
	sort.Slice(hits, func(i, j int) bool { return hits[i].Score > hits[j].Score })
	if len(hits) > limit {
		hits = hits[:limit]
	}
	return hits
}
