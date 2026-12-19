// @file natural_test.go
// @description Tests the reading order of comic pages.
package filepreview

import "testing"

func TestNaturalOrderCompares(t *testing.T) {
	for _, tc := range []struct{ a, b string }{{"p2", "p10"}, {"a/p1.png", "b/p1.png"}, {"P1", "p2"}, {"p01", "p2"}, {"p", "p1"}} {
		if !naturalLess(tc.a, tc.b) || naturalLess(tc.b, tc.a) {
			t.Errorf("%q should sort before %q", tc.a, tc.b)
		}
	}
}
