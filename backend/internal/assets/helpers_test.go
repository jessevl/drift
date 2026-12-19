// @file helpers_test.go
// @description Tiny helpers for the assets tests.
package assets_test

import (
	"io"
	"strings"
)

func stringReader(s string) io.Reader { return strings.NewReader(s) }
