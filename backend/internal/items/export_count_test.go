// @file export_count_test.go
// @description Test hooks for the cached duplicate count.
package items

// ResetDuplicateCountsForTest empties the cache.
func ResetDuplicateCountsForTest() {
	duplicateCounts.Lock()
	duplicateCounts.byWorkspace = map[string]*countEntry{}
	duplicateCounts.Unlock()
}

// SetCountDoneForTest installs a callback run after each background count and returns the function that removes it.
func SetCountDoneForTest(f func()) func() {
	countDone = f
	return func() { countDone = nil }
}
