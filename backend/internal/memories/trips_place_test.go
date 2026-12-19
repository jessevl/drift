// @file trips_place_test.go
// @description How a trip is titled: one city, several cities of one region (the region), two countries (two cities), and never "Near ...".
package memories

import "testing"

func runAt(points ...[2]float64) []geoPhoto {
	var run []geoPhoto
	for _, p := range points {
		for i := 0; i < 4; i++ {
			run = append(run, geoPhoto{photo: photo{Lat: p[0], Lon: p[1]}})
		}
	}
	return run
}

func TestTripPlaceNaming(t *testing.T) {
	lisbon, porto := [2]float64{38.7223, -9.1393}, [2]float64{41.1496, -8.6110}
	portimao, faro, albufeira := [2]float64{37.14, -8.54}, [2]float64{37.02, -7.93}, [2]float64{37.09, -8.25}
	paris := [2]float64{48.8566, 2.3522}

	if got := tripPlace(runAt(lisbon)); got != "Lisbon" {
		t.Errorf("one city: %q", got)
	}
	if got := tripPlace(runAt(portimao, faro, albufeira)); got != "Faro" {
		t.Errorf("three cities of one region should be titled by the region: %q", got)
	}
	// Two cities in different regions of one country keep the median city.
	if got := tripPlace(runAt(lisbon, porto, porto)); got != "Porto" {
		t.Errorf("two regions: %q", got)
	}
	if got := tripPlace(runAt(lisbon, lisbon, paris, paris, paris)); got != "Paris and Lisbon" {
		t.Errorf("two countries: %q", got)
	}
	// Between the 25 km and 100 km rings the city is named without "Near".
	if got := tripPlace(runAt([2]float64{37.4, -8.4})); got != "Portimão" {
		t.Errorf("near: %q", got)
	}
	// The open sea has no trip name.
	if got := tripPlace(runAt([2]float64{30, -40})); got != "" {
		t.Errorf("sea: %q", got)
	}
}
