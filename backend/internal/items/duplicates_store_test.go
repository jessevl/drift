// @file duplicates_store_test.go
// @description A summary's fresh count replaces the row's cached figure.
package items

import "testing"

func TestStoreDuplicateCountServedToRow(t *testing.T) {
	ResetDuplicateCountsForTest()
	StoreDuplicateCount("w1", 51, false)
	got := CachedDuplicateCount(nil, "w1")
	if got.Groups == nil || *got.Groups != 51 {
		t.Fatalf("row figure = %v, want 51", got.Groups)
	}
}
