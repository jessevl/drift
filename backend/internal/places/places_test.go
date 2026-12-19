// @file places_test.go
// @description The offline city table: known coordinates, the ocean, the poles, the antimeridian, population preference and search.
package places

import (
	"testing"
	"time"
)

func TestNearestKnownCities(t *testing.T) {
	cases := []struct {
		name     string
		lat, lon float64
		want     string
	}{
		{"Lisbon", 38.7223, -9.1393, "Lisbon, Portugal"},
		{"Paris centre", 48.8566, 2.3522, "Paris, France"},
		{"a suburb of Paris", 48.93, 2.45, "Paris, France"},
		{"Sydney", -33.8688, 151.2093, "Sydney, Australia"},
		{"New York", 40.7128, -74.006, "New York City, United States"},
	}
	for _, c := range cases {
		m, ok := Nearest(c.lat, c.lon)
		if !ok || m.Label() != c.want {
			t.Errorf("%s: got %q (%v), want %q", c.name, m.Label(), ok, c.want)
		}
	}
}

func TestNearestNowhere(t *testing.T) {
	for name, c := range map[string][2]float64{"mid Atlantic": {30, -40}, "South Pole": {-90, 0}, "Sahara": {23, 10}} {
		if m, ok := Nearest(c[0], c[1]); ok {
			t.Errorf("%s resolved to %s", name, m.Label())
		}
	}
}

func TestNearestAntimeridianAndPoles(t *testing.T) {
	// Anadyr (64.7 N, 177.5 E) is found from the other side of the 180th meridian.
	if m, ok := NearestAny(64.7, -179.5, 300); !ok || m.City != "Anadyr" {
		t.Errorf("across the antimeridian: %v %v", m.City, ok)
	}
	if m, ok := Nearest(64.75, 177.6); !ok || m.City != "Anadyr" {
		t.Errorf("Anadyr: %v %v", m.City, ok)
	}
	if _, ok := Nearest(78.2232, 15.6267); !ok { // Longyearbyen, 78 degrees north
		t.Error("Longyearbyen not found")
	}
	if _, ok := Nearest(91, 0); ok {
		t.Error("out-of-range latitude resolved")
	}
}

func TestNearestPrefersPopulousCity(t *testing.T) {
	m, ok := Nearest(38.7, -9.3) // Cascais is nearer, Lisbon is larger and within 25 km
	if !ok || m.City != "Lisbon" {
		t.Errorf("got %v", m.City)
	}
}

func TestSearch(t *testing.T) {
	got := Search("lisb", 5)
	if len(got) == 0 || got[0].City != "Lisbon" {
		t.Errorf("lisb -> %v", got)
	}
	if got := Search("Zürich", 3); len(got) == 0 || got[0].City != "Zürich" {
		t.Errorf("Zürich -> %v", got)
	}
	if got := Search("zurich", 3); len(got) == 0 {
		t.Error("diacritics must not matter")
	}
	if Search("", 5) != nil {
		t.Error("empty query")
	}
	if Count() < 20000 {
		t.Errorf("table has %d cities", Count())
	}
}

func BenchmarkNearest(b *testing.B) {
	Nearest(0, 0)
	for i := 0; i < b.N; i++ {
		Nearest(38.7223, -9.1393)
	}
}

func TestEmbeddedTablesAreDroppedWhenIdle(t *testing.T) {
	l := newLazy(func() *int { v := 1; return &v })
	l.idle = 30 * time.Millisecond
	if *l.get() != 1 || !l.loaded() {
		t.Fatal("not built on first use")
	}
	time.Sleep(15 * time.Millisecond)
	l.get() // a use pushes the drop back
	time.Sleep(20 * time.Millisecond)
	if !l.loaded() {
		t.Fatal("dropped while in use")
	}
	deadline := time.Now().Add(2 * time.Second)
	for l.loaded() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if l.loaded() {
		t.Fatal("still loaded when idle")
	}
	if *l.get() != 1 {
		t.Fatal("not rebuilt")
	}
}
