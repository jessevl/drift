// @file rows.go
// @description The rows of a restore request and their checks: the index row as Yard passes it through, the strict blob value, the path split into names Drift allows, and the plain reasons a row is refused.
// Used by: plan.go, apply.go, routes.go. Contract: docs/api/suite-restore.md.
//
// Every field is hostile: Yard only passes through what a restic snapshot holds. A row is accepted only when its
// state, kind, path and blob are exactly what Drift's own index writes, so nothing here ever builds a path
// or a storage key from text that was not matched first.
package suiterestore

import (
	"regexp"
	"strconv"
	"strings"
	"time"

	"drift/internal/index"
	"drift/internal/types"
	"drift/internal/uploads"
)

// MaxRows bounds the rows of one plan or apply call.
const MaxRows = 1000

// MaxDepth is the deepest folder chain a restored path may have (the depth uploads allow).
const MaxDepth = 64

// maxPathBytes bounds the whole path; names are bounded to 255 bytes each by the name rules.
const maxPathBytes = 4096

// Row is one index row as Yard sends it. Size is informative only: Drift reads the size of the stored bytes.
type Row struct {
	State    string `json:"state"`
	Kind     string `json:"kind"`
	Path     string `json:"path"`
	Blob     string `json:"blob"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
}

// blobValue is the only accepted blob value: `blobs/<2 hex>/<64 hex>`, lower case.
var blobValue = regexp.MustCompile(`^blobs/([0-9a-f]{2})/([0-9a-f]{64})$`)

// The plain reasons Yard shows to the owner.
const (
	reasonNative  = "Pages, task lists, whiteboards, bases and albums come back only with a restore of all of Drift."
	reasonDir     = "Folders come back with the files in them; there is nothing to restore for a folder by itself."
	reasonVersion = "Older versions are not restored one by one yet. Restore the current file, or copy this version to a folder instead."
	reasonBlob    = "This row does not name the file's content in a form Drift knows."
	reasonNoBytes = "The file's content was not sent."
)

// parsed is a row that passed the checks.
type parsed struct {
	folders  []string // the folder names, outermost first
	name     string   // the file name
	sha      string
	modified time.Time // zero: none
}

// check validates a row and returns it parsed, or the reason it is refused.
func check(r Row, now time.Time) (parsed, string) {
	switch r.State {
	case index.StateLive, index.StateTrash:
	case index.StateVersion:
		return parsed{}, reasonVersion
	default:
		return parsed{}, "This row has a state Drift does not know."
	}
	switch r.Kind {
	case index.KindFile:
	case index.KindDir:
		return parsed{}, reasonDir
	case index.KindNative:
		return parsed{}, reasonNative
	default:
		return parsed{}, "This row has a kind Drift does not know."
	}
	m := blobValue.FindStringSubmatch(r.Blob)
	if m == nil || !strings.HasPrefix(m[2], m[1]) {
		return parsed{}, reasonBlob
	}
	p := parsed{sha: m[2]}
	var reason string
	if p.folders, p.name, reason = splitPath(r.Path); reason != "" {
		return parsed{}, reason
	}
	if r.Modified != "" {
		if t, err := time.Parse(time.RFC3339, r.Modified); err == nil {
			p.modified = uploads.ParseModified(strconv.FormatInt(t.UnixMilli(), 10), now)
		}
	}
	return p, ""
}

// splitPath splits an index path into folder names and a file name. Every part must be a name Drift allows exactly as
// written (no trimming, no empty part, no "." or "..", no control character or backslash, at most 255 bytes).
func splitPath(path string) (folders []string, name, reason string) {
	if path == "" || len(path) > maxPathBytes {
		return nil, "", "This path is empty or too long for Drift."
	}
	parts := strings.Split(path, "/")
	if len(parts) > MaxDepth+1 {
		return nil, "", "This path is nested deeper than Drift allows."
	}
	for i, part := range parts {
		itemType := types.TypeFolder
		if i == len(parts)-1 {
			itemType = types.TypeFile
		}
		if clean, err := types.NormalizeName(itemType, part); err != nil || clean != part {
			return nil, "", "Drift does not allow the name \"" + shown(part) + "\" (empty, too long, or it holds a slash, a backslash or a control character)."
		}
	}
	return parts[:len(parts)-1], parts[len(parts)-1], ""
}

// shown makes a hostile name safe and short to put in a message.
func shown(s string) string {
	var b strings.Builder
	for _, r := range s {
		if b.Len() >= 40 {
			b.WriteString("...")
			break
		}
		if r < 0x20 || r == 0x7f {
			r = '?'
		}
		b.WriteRune(r)
	}
	return b.String()
}
