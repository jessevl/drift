// @file grouping_test.go
// @description Tests the rules of the grouping and of matching on made-up faces: relatives who look alike stay apart when they are pictured together, a chain of in-between faces does not join two people, a person's different looks join, answers of the user hold, and a new face goes to a named person only when nobody else is a better or equal match.
// Used by: go test.
package faces

import (
	"context"
	"fmt"
	"math"
	"math/rand"
	"testing"
)

// madeUp is a face of a person: the look of their family (shared by relatives), their own, and what differs from photo
// to photo. Two faces of one person are about 0.6 alike, two of relatives about 0.45, two of strangers about 0.
func madeUp(r *rand.Rand, family, person int, photo string) groupFace {
	v := make([]float32, Dim)
	for i := range v {
		v[i] = float32(r.NormFloat64() * 0.057)
	}
	v[family] += 0.68
	v[20+person] += 0.4
	e, _ := normalize(v)
	return groupFace{emb: e, photo: photo, link: true}
}

func grouped(t *testing.T, in []groupFace) []*faceGroup {
	t.Helper()
	out, err := groupFaces(context.Background(), in)
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	for _, g := range out {
		seen += len(g.faces)
	}
	if seen != len(in) {
		t.Fatalf("%d of %d faces are in a group", seen, len(in))
	}
	return out
}

// mixed counts the faces that are not of the person most of their group shows.
func mixed(groups []*faceGroup, who []int) int {
	wrong := 0
	for _, g := range groups {
		of, top := map[int]int{}, 0
		for _, i := range g.faces {
			of[who[i]]++
			top = max(top, of[who[i]])
		}
		wrong += len(g.faces) - top
	}
	return wrong
}

// household is a mother and two daughters, pictured together in every other photo.
func household(r *rand.Rand, photos int) (in []groupFace, who []int) {
	for n := 0; n < photos; n++ {
		for person := 0; person < 3; person++ {
			photo := fmt.Sprint("together", n)
			if n%2 == 1 {
				photo = fmt.Sprint("alone", n, person)
			}
			in, who = append(in, madeUp(r, 0, person, photo)), append(who, person)
		}
	}
	return in, who
}

func TestRelativesPicturedTogetherStayApart(t *testing.T) {
	in, who := household(rand.New(rand.NewSource(1)), 80)
	groups := grouped(t, in)
	if n := mixed(groups, who); n > 0 {
		t.Fatalf("%d of %d faces are with the wrong relative", n, len(in))
	}
	for n, g := range groups[:3] {
		if len(g.faces) < 70 {
			t.Fatalf("group %d holds %d of 80 faces", n, len(g.faces))
		}
	}
	for i := range in { // without the photos they cannot be told apart by these rules: the photos are what does it
		in[i].photo = fmt.Sprint(i)
	}
	if n := mixed(grouped(t, in), who); n == 0 {
		t.Fatal("the faces are too easy: the photos they share made no difference")
	}
}

func TestFacesInBetweenDoNotJoinTwoPeople(t *testing.T) {
	r := rand.New(rand.NewSource(2))
	var in []groupFace
	var who []int
	blend := func(person int, own float32) {
		v := make([]float32, Dim)
		for i := range v {
			v[i] = float32(r.NormFloat64() * 0.045)
		}
		v[0], v[1] = own, 1-own
		e, _ := normalize(v)
		in, who = append(in, groupFace{emb: e, photo: fmt.Sprint(len(in)), link: true}), append(who, person)
	}
	for n := 0; n < 40; n++ {
		blend(0, 0.95)
		blend(1, 0.05)
	}
	for n := 0; n < 8; n++ { // a few faces that look like either
		blend(2, 0.2+0.085*float32(n))
	}
	for _, g := range grouped(t, in) {
		of := map[int]int{}
		for _, i := range g.faces {
			of[who[i]]++
		}
		if of[0] > 0 && of[1] > 0 {
			t.Fatalf("one group holds both people: %v", of)
		}
	}
}

func TestConfirmedPeopleNeverJoinAndRejectionsHold(t *testing.T) {
	r := rand.New(rand.NewSource(3))
	var in []groupFace
	for n := 0; n < 20; n++ {
		in = append(in, madeUp(r, 0, 0, fmt.Sprint(n)))
	}
	in[0].owner, in[1].owner = "ana", "ben" // the same face to the machine, two people to the user
	groups := grouped(t, in)
	owners := map[string]int{}
	for _, g := range groups {
		if g.owner != "" {
			owners[g.owner]++
		}
	}
	if owners["ana"] != 1 || owners["ben"] != 1 {
		t.Fatalf("groups of the confirmed people: %v", owners)
	}
	for i := range in {
		in[i].owner = ""
		if i > 0 && i < 5 {
			in[i].rejected = map[string]bool{"ana": true}
		}
	}
	in[19].owner = "ana"
	for _, g := range grouped(t, in) {
		if g.owner == "ana" && len(g.faces) > 15 {
			t.Fatalf("Ana has %d faces, the rejected ones among them", len(g.faces))
		}
	}
}

func TestSimilarityIsCosine(t *testing.T) {
	r := rand.New(rand.NewSource(4))
	a, b := madeUp(r, 0, 0, "").emb, madeUp(r, 0, 1, "").emb
	if d := similarity(&a, &b) - Cosine(&a, &b); d > 1e-5 || d < -1e-5 {
		t.Fatalf("similarity %v, cosine %v", similarity(&a, &b), Cosine(&a, &b))
	}
}

func TestGroupingStopsWhenAsked(t *testing.T) {
	in, _ := household(rand.New(rand.NewSource(5)), 10)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := groupFaces(ctx, in); err == nil {
		t.Fatal("a cancelled run finished")
	}
}

func TestMatchLeavesRoomForDoubt(t *testing.T) {
	towards := func(weights ...float32) Embedding {
		v := make([]float32, Dim)
		copy(v, weights)
		v[Dim-1] = 0.2
		e, _ := normalize(v)
		return e
	}
	mother := centre{"mother", towards(1), true}
	daughter := centre{"daughter", towards(0.6, 0.8), false} // a suggested person nobody named yet
	clear := func(e Embedding) candidate { return candidate{emb: e, usable: true, clear: true} }
	for _, c := range []struct {
		name    string
		centres []centre
		faces   []candidate
		taken   map[string]bool
		want    []answer
	}{
		{"her own face", []centre{mother, daughter}, []candidate{clear(towards(1, 0.1))}, nil, []answer{{person: "mother"}}},
		{"the daughter's, whom nobody named", []centre{mother, daughter}, []candidate{clear(towards(0.6, 0.7))}, nil, []answer{{}}},
		{"between the two", []centre{mother, daughter}, []candidate{clear(towards(1, 0.5))}, nil, []answer{{ask: "mother"}}},
		{"two faces in one photo", []centre{mother}, []candidate{clear(towards(0.7, 0.6)), clear(towards(1, 0.1))}, nil, []answer{{}, {person: "mother"}}},
		{"she is in the photo already", []centre{mother}, []candidate{clear(towards(1))}, map[string]bool{"mother": true}, []answer{{}}},
		{"a blurry face", []centre{mother}, []candidate{{emb: towards(1), usable: true}}, nil, []answer{{ask: "mother"}}},
		{"not her, the user said", []centre{mother}, []candidate{{emb: towards(1), usable: true, clear: true, rejected: map[string]bool{"mother": true}}}, nil, []answer{{}}},
		{"nobody is named", []centre{daughter}, []candidate{clear(towards(0.6, 0.8))}, nil, []answer{{}}},
	} {
		taken := c.taken
		if taken == nil {
			taken = map[string]bool{}
		}
		for i, got := range match(c.centres, c.faces, taken) {
			if got.person != c.want[i].person || got.ask != c.want[i].ask {
				t.Errorf("%s: face %d is %+v, want %+v", c.name, i, got, c.want[i])
			}
		}
	}
}

// groupAt is a group of n faces that point at the angles given, in the plane of the first two numbers.
func groupAt(owner string, angles ...float64) *faceGroup {
	var g *faceGroup
	for i, a := range angles {
		v := make([]float32, Dim)
		v[0], v[1] = float32(math.Cos(a)), float32(math.Sin(a))
		e, _ := normalize(v)
		f := newGroup(i, &groupFace{emb: e, photo: fmt.Sprint(owner, i, a), owner: owner})
		if g == nil {
			g = f
		} else {
			g.absorb(f)
		}
	}
	return g
}

func TestGroupsJoinAsAWhole(t *testing.T) {
	angle := math.Acos // of a similarity
	for _, c := range []struct {
		name string
		a, b *faceGroup
		want bool
	}{
		{"one look", groupAt("", 0, 0.1, 0.2, 0.3), groupAt("", 0.2, 0.3, 0.4, 0.5), true},
		{"one close pair, the rest far off", groupAt("", 0, 0.1, 1.2), groupAt("", 1.9, 2.1, 2.2), false},
		{"alike, but each much more like itself", groupAt("", 0, 0.01, 0.02, 0.03), groupAt("", angle(0.6), angle(0.61), angle(0.62), angle(0.63)), false},
		{"as far apart as single faces may be", groupAt("", 0), groupAt("", angle(0.6)), true},
		{"less than a new face of a named person must be", groupAt("ana", 0), groupAt("", angle(0.45)), false},
	} {
		if got := c.a.fits(c.b); got != c.want {
			t.Errorf("%s: fits %v, want %v (likeness %.2f)", c.name, got, c.want, c.a.likeness(c.b))
		}
	}
	// Faces that joined a named person on their own do not lead on to others.
	ana := groupAt("ana", 0)
	ana.absorb(groupAt("", 0.9, 0.95))
	if ana.fits(groupAt("", angle(0.45))) {
		t.Error("a face joined Ana because it is like one the machine had added")
	}
}
