// @file grouping.go
// @description Which faces are the same person: groupFaces takes every face of a workspace and returns groups. It starts from the closest pairs and joins two groups only when they fit as a whole, which three rules decide: the average similarity of all their pairs is high enough, it is not far below how alike the faces within each group are, and the two do not appear in the same photos (one person is in a photo once, so people who are pictured together are different people, however alike they look). Faces a person confirmed start together and two confirmed people never join.
// Used by: cluster.go (the grouping run).
//
// Joining on one close pair instead would chain: a face of a daughter that happens to look like her mother's would join
// the two of them, and more photos make such a pair more likely. The pairwise pass is brute force and the slow part;
// it takes one core, since it runs beside everything else the server does.
package faces

import (
	"cmp"
	"context"
	"math"
	"slices"
)

const (
	// neighbours is how many of its closest faces each face is compared with for joining.
	neighbours = 20
	// LinkThreshold is the similarity from which two faces are a pair worth looking at.
	LinkThreshold = 0.4
	// JoinThreshold is the average similarity over all pairs of two groups from which they are one person. An average
	// over everyday photos of one person is about 0.4, of two strangers below 0.1.
	JoinThreshold = 0.33
	// JoinRatio is how far that average may be below the average within either group: two people who look alike are
	// less like each other than like themselves.
	JoinRatio = 0.7
	// ratioFaces is the size from which a group's own average says something.
	ratioFaces = 4
	// photoTolerance allows one shared photo per this many faces of the smaller group (a mirror, a collage).
	photoTolerance = 20
	// rejectedShare is the part of a group (one in so many) whose rejections hold for all of it.
	rejectedShare = 20
	// maxPasses bounds the rounds over the pairs; joining settles after a few.
	maxPasses = 20
)

// groupFace is one face as the grouping sees it.
type groupFace struct {
	emb   Embedding
	photo string
	// link is false for a face too small or blurry to connect others; it stays alone.
	link bool
	// owner is the person the user said this is, or "".
	owner string
	// rejected are the people this face is known not to be.
	rejected map[string]bool
}

// faceGroup is a set of faces that are one person. owner is the confirmed person it belongs to, or "".
type faceGroup struct {
	faces []int
	owner string
	sum   Centre
	// confirmed is the sum of the faces the user said are the owner.
	confirmed Centre
	photos    map[string]bool
	rejected  map[string]int
}

func newGroup(i int, f *groupFace) *faceGroup {
	g := &faceGroup{faces: []int{i}, owner: f.owner, photos: map[string]bool{f.photo: true}}
	g.sum.Add(&f.emb, 1)
	if f.owner != "" {
		g.confirmed.Add(&f.emb, 1)
	}
	for p := range f.rejected {
		if g.rejected == nil {
			g.rejected = map[string]int{}
		}
		g.rejected[p]++
	}
	return g
}

// absorb adds the faces of o to g.
func (g *faceGroup) absorb(o *faceGroup) {
	g.faces = append(g.faces, o.faces...)
	if g.owner == "" {
		g.owner = o.owner
	}
	for i := range g.sum {
		g.sum[i] += o.sum[i]
		g.confirmed[i] += o.confirmed[i]
	}
	for p := range o.photos {
		g.photos[p] = true
	}
	for p, n := range o.rejected {
		if g.rejected == nil {
			g.rejected = map[string]int{}
		}
		g.rejected[p] += n
	}
}

func dotSums(a, b *Centre) float64 {
	var s float64
	for i := range a {
		s += float64(a[i]) * float64(b[i])
	}
	return s
}

// likeness is the average similarity over all pairs of a face of g and a face of o.
func (g *faceGroup) likeness(o *faceGroup) float64 {
	return dotSums(&g.sum, &o.sum) / float64(len(g.faces)) / float64(len(o.faces))
}

// within is the average similarity over all pairs of faces of g.
func (g *faceGroup) within() float64 {
	n := float64(len(g.faces))
	return (dotSums(&g.sum, &g.sum) - n) / (n * (n - 1))
}

// together reports whether the two are in the same photos too often to be one person.
func (g *faceGroup) together(o *faceGroup) bool {
	a, b := g, o
	if len(a.photos) < len(b.photos) {
		a, b = b, a
	}
	shared := 0
	for p := range b.photos {
		if a.photos[p] {
			shared++
		}
	}
	return shared*photoTolerance > min(len(a.faces), len(b.faces))
}

// isNot reports whether the faces of g were said not to be this person. One answer is about that face; two say
// something about the faces they belong with.
func (g *faceGroup) isNot(person string) bool {
	n := g.rejected[person]
	return person != "" && (n == len(g.faces) || (n > 1 && n*rejectedShare > len(g.faces)))
}

// near is the similarity of the two centres, what a single new face is matched by. The faces confirmed as a person are
// their centre: those that joined them since would lead on to others.
func (g *faceGroup) near(o *faceGroup) float64 {
	a, b := &g.sum, &o.sum
	if g.owner != "" {
		a = &g.confirmed
	}
	if o.owner != "" {
		b = &o.confirmed
	}
	return dotSums(a, b) / math.Sqrt(dotSums(a, a)*dotSums(b, b))
}

// fits reports whether the two groups are one person.
func (g *faceGroup) fits(o *faceGroup) bool {
	if g.owner != "" && o.owner != "" && g.owner != o.owner {
		return false
	}
	if g.isNot(o.owner) || o.isNot(g.owner) {
		return false
	}
	if (g.owner != "" || o.owner != "") && g.near(o) < AssignThreshold {
		return false // as strict as adding a new face to a person
	}
	like := g.likeness(o)
	if like < JoinThreshold {
		return false
	}
	for _, x := range [2]*faceGroup{g, o} {
		if len(x.faces) >= ratioFaces && like < JoinRatio*x.within() {
			return false
		}
	}
	return !g.together(o)
}

type pair struct {
	a, b int32
	sim  float32
}

// closest keeps the best `neighbours` pairs of one face, best first.
type closest []pair

func (c *closest) offer(p pair) {
	s := *c
	if len(s) == neighbours {
		if p.sim <= s[len(s)-1].sim {
			return
		}
		s = s[:len(s)-1]
	}
	at := len(s)
	s = append(s, p)
	for ; at > 0 && s[at-1].sim < p.sim; at-- {
		s[at] = s[at-1]
	}
	s[at] = p
	*c = s
}

// similarity is Cosine, written so that the processor can work on several products at once.
func similarity(a, b *Embedding) float32 {
	var s0, s1, s2, s3 float32
	for i := 0; i < Dim; i += 8 {
		x, y := (*[8]float32)(a[i:i+8]), (*[8]float32)(b[i:i+8])
		s0 += x[0]*y[0] + x[4]*y[4]
		s1 += x[1]*y[1] + x[5]*y[5]
		s2 += x[2]*y[2] + x[6]*y[6]
		s3 += x[3]*y[3] + x[7]*y[7]
	}
	return s0 + s1 + s2 + s3
}

// closePairs are the pairs of each face with its closest others, the closest pair first.
func closePairs(ctx context.Context, faces []groupFace) ([]pair, error) {
	best := make([]closest, len(faces))
	for i := range faces {
		if i%64 == 0 && ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if !faces[i].link {
			continue
		}
		for j := i + 1; j < len(faces); j++ {
			if !faces[j].link {
				continue
			}
			if sim := similarity(&faces[i].emb, &faces[j].emb); sim >= LinkThreshold {
				p := pair{int32(i), int32(j), sim}
				best[i].offer(p)
				best[j].offer(p)
			}
		}
	}
	var out []pair
	for _, c := range best {
		out = append(out, c...)
	}
	slices.SortFunc(out, func(x, y pair) int {
		return cmp.Or(cmp.Compare(y.sim, x.sim), cmp.Compare(x.a, y.a), cmp.Compare(x.b, y.b))
	})
	return slices.Compact(out), nil // a pair that is close for both faces is in there twice
}

// groupFaces divides the faces into groups of one person each, every face in exactly one.
func groupFaces(ctx context.Context, faces []groupFace) ([]*faceGroup, error) {
	groups := make([]*faceGroup, len(faces)) // by root
	uf := newUnionFind(len(faces))
	confirmed := map[string]int{}
	for i := range faces {
		groups[i] = newGroup(i, &faces[i])
	}
	join := func(a, b int) {
		if len(groups[a].faces) < len(groups[b].faces) {
			a, b = b, a
		}
		groups[a].absorb(groups[b])
		groups[b] = nil
		uf.parent[b] = a
	}
	for i := range faces {
		if p := faces[i].owner; p != "" {
			if j, ok := confirmed[p]; ok {
				join(uf.find(j), uf.find(i))
			} else {
				confirmed[p] = i
			}
		}
	}
	pairs, err := closePairs(ctx, faces)
	if err != nil {
		return nil, err
	}
	// Two groups that did not fit are compared again only once one of them has grown.
	type sizes [2]int
	refused := map[[2]int]sizes{}
	for pass := 0; pass < maxPasses; pass++ {
		joined := false
		for n, p := range pairs {
			if n%4096 == 0 && ctx.Err() != nil {
				return nil, ctx.Err()
			}
			a, b := uf.find(int(p.a)), uf.find(int(p.b))
			if a == b {
				continue
			}
			key := [2]int{min(a, b), max(a, b)}
			now := sizes{len(groups[key[0]].faces), len(groups[key[1]].faces)}
			if refused[key] == now {
				continue
			}
			if !groups[a].fits(groups[b]) {
				refused[key] = now
				continue
			}
			join(a, b)
			joined = true
		}
		if !joined {
			break
		}
	}
	out := make([]*faceGroup, 0, len(groups))
	for _, g := range groups {
		if g != nil {
			out = append(out, g)
		}
	}
	// The largest first; the same faces always give the same order.
	slices.SortFunc(out, func(x, y *faceGroup) int {
		return cmp.Or(cmp.Compare(len(y.faces), len(x.faces)), cmp.Compare(slices.Min(x.faces), slices.Min(y.faces)))
	})
	return out, nil
}

type unionFind struct{ parent []int }

func newUnionFind(n int) *unionFind {
	p := make([]int, n)
	for i := range p {
		p[i] = i
	}
	return &unionFind{p}
}

func (u *unionFind) find(i int) int {
	for u.parent[i] != i {
		u.parent[i] = u.parent[u.parent[i]]
		i = u.parent[i]
	}
	return i
}
