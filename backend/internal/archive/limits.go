// @file limits.go
// @description What a zip may hold before "Extract here" unpacks it: entry count, total size, compression ratio and safe paths.
// Used by: extract.go.
//
// Everything is decided from the central directory, before one byte is written, and the sizes are enforced again
// while the bytes are copied (a header can lie). The ratio limit only applies above one megabyte: a few kilobytes of
// zeros compress by more than 100 to 1 in any honest archive.
package archive

import (
	"archive/zip"
	"errors"
	"fmt"
	"os"
	"path"
	"regexp"
	"strings"
)

// Limits bound an archive that is extracted.
type Limits struct {
	MaxEntries int
	// MaxBytes is the total uncompressed size.
	MaxBytes int64
	// MaxRatio is the largest uncompressed : compressed ratio.
	MaxRatio int64
}

// DefaultLimits bound what one archive may unpack to: 10,000 entries, 10 GB, 1:100.
var DefaultLimits = Limits{MaxEntries: 10_000, MaxBytes: 10 << 30, MaxRatio: 100}

// ratioFloor is the size below which the ratio is not checked.
const ratioFloor = 1 << 20

// Refusals. They are shown to the person, so they say what to do.
var (
	ErrTooManyEntries = errors.New("This archive holds more than 10,000 entries, so it cannot be extracted here")
	ErrTooLarge       = errors.New("This archive would unpack to more than 10 GB, so it cannot be extracted here")
	ErrRatio          = errors.New("This archive is compressed more than 100 to 1, which looks like a zip bomb, so it was not extracted")
	ErrUnsafePath     = errors.New("This archive has an entry that points outside its folder, so it was not extracted")
)

// Entry is one thing to create from an archive.
type Entry struct {
	File *zip.File
	// Path is the clean, slash-separated path below the destination folder.
	Path string
	Dir  bool
}

var driveLetter = regexp.MustCompile(`^[A-Za-z]:`)

// cleanPath turns an entry name into a relative path, or reports ErrUnsafePath for names that escape the folder:
// absolute paths, drive letters, NUL bytes and ".." segments (backslashes count as separators, as Windows tools write them).
func cleanPath(name string) (string, error) {
	if strings.ContainsRune(name, 0) {
		return "", ErrUnsafePath
	}
	name = strings.ReplaceAll(name, "\\", "/")
	if strings.HasPrefix(name, "/") || driveLetter.MatchString(name) {
		return "", ErrUnsafePath
	}
	var kept []string
	for _, seg := range strings.Split(name, "/") {
		switch seg {
		case "", ".":
		case "..":
			return "", ErrUnsafePath
		default:
			kept = append(kept, seg)
		}
	}
	return strings.Join(kept, "/"), nil
}

// junk reports entries that only exist because of the tool that wrote the archive.
func junk(p string) bool {
	base := path.Base(p)
	return strings.HasPrefix(p, "__MACOSX/") || base == ".DS_Store" || strings.HasPrefix(base, "._")
}

// Plan checks the archive against the limits and returns what to create, folders first in archive order. compressed is
// the archive's own size. Symbolic links and tool junk (__MACOSX, .DS_Store) are left out.
func Plan(zr *zip.Reader, compressed int64, lim Limits) ([]Entry, error) {
	if len(zr.File) > lim.MaxEntries {
		return nil, ErrTooManyEntries
	}
	var total uint64
	out := make([]Entry, 0, len(zr.File))
	for _, f := range zr.File {
		p, err := cleanPath(f.Name)
		if err != nil {
			return nil, fmt.Errorf("%q: %w", f.Name, err)
		}
		size := f.UncompressedSize64
		if total+size < total || total+size > uint64(lim.MaxBytes) {
			return nil, ErrTooLarge
		}
		total += size
		if size > ratioFloor && f.CompressedSize64*uint64(lim.MaxRatio) < size {
			return nil, ErrRatio
		}
		if p == "" || junk(p) || f.Mode()&os.ModeSymlink != 0 {
			continue
		}
		out = append(out, Entry{File: f, Path: p, Dir: f.FileInfo().IsDir()})
	}
	if total > ratioFloor && uint64(compressed)*uint64(lim.MaxRatio) < total {
		return nil, ErrRatio
	}
	return out, nil
}
