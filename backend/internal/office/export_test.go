// @file export_test.go
// @description Lets the external tests lower the editor's size cap.
package office

import "testing"

// SetMaxBytes lowers the size cap for one test.
func SetMaxBytes(t *testing.T, n int64) {
	old := maxBytes
	maxBytes = n
	t.Cleanup(func() { maxBytes = old })
}
