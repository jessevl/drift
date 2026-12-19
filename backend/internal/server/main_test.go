// @file main_test.go
// @description Keeps the owner link out of the test output.
package server

import (
	"io"
	"os"
	"testing"
)

func TestMain(m *testing.M) {
	ownerLinkOut = io.Discard
	os.Exit(m.Run())
}
