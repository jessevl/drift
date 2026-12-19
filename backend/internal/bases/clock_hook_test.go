// @file clock_hook_test.go
// @description Exposes package internals to the external tests: the clock (so a test can fix "now" for today() and the volatile recompute) and the chunked reverse-link query (for its query-plan test).
package bases

import "time"

// SetClockForTest replaces the clock and returns a function that puts it back.
func SetClockForTest(now func() time.Time) func() {
	old := clock
	clock = now
	return func() { clock = old }
}

// ReverseLinksSQLForTest is the chunked reverse-link query with two targets ({:t0}, {:t1}), for the query-plan test.
func ReverseLinksSQLForTest() string { return reverseLinksSQL("{:t0},{:t1}") }
