// @file errors.go
// @description Small helpers shared by the blob store and its routes.
package blobs

import (
	"database/sql"
	"errors"
	"io"
	"io/fs"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
)

// isNotFound reports whether a storage error means the object does not exist.
func isNotFound(err error) bool {
	return errors.Is(err, filesystem.ErrNotFound) || errors.Is(err, fs.ErrNotExist)
}

func isNoRows(err error) bool { return errors.Is(err, sql.ErrNoRows) }

var errEOF = io.EOF
