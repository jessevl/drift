// @file entry.go
// @description One row of an index file (format v1): the fields, the escaping of path and note, and the line format.
// Used by: scan.go, write.go, read.go and internal/restore (drift tree --from-index).
//
// The index format is a public contract: other software reads these files. Version 1 is UTF-8 with LF line
// ends. Header lines start with "#". Rows have seven fields separated by one TAB. In path and note a backslash, TAB,
// LF and CR are written as \\, \t, \n and \r, so no field ever holds a TAB or a line break.
package index

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Version is the format version, written in the first line.
const Version = 1

// Row states, in the order they are sorted.
const (
	StateLive    = "live"
	StateTrash   = "trash"
	StateVersion = "version"
)

// Row kinds.
const (
	KindFile   = "file"
	KindDir    = "dir"
	KindNative = "native"
)

// Columns is the column list written in the header.
const Columns = "state kind path blob size modified note"

// Entry is one row.
type Entry struct {
	State    string
	Kind     string
	Path     string // inside the workspace, "/"-separated, unescaped
	Blob     string // relative to the storage folder; empty for dir and native
	Size     int64
	Modified time.Time
	Note     string // unescaped
}

// Escape writes a path or note as the format wants it.
func Escape(s string) string {
	if !strings.ContainsAny(s, "\\\t\n\r") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '\\':
			b.WriteString(`\\`)
		case '\t':
			b.WriteString(`\t`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		default:
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

// Unescape reverses Escape. An unknown escape is kept as it is, so a damaged line never loses text.
func Unescape(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] != '\\' || i+1 == len(s) {
			b.WriteByte(s[i])
			continue
		}
		i++
		switch s[i] {
		case '\\':
			b.WriteByte('\\')
		case 't':
			b.WriteByte('\t')
		case 'n':
			b.WriteByte('\n')
		case 'r':
			b.WriteByte('\r')
		default:
			b.WriteByte('\\')
			b.WriteByte(s[i])
		}
	}
	return b.String()
}

// Line is the row as one line without its line end.
func (e Entry) Line() string {
	return e.State + "\t" + e.Kind + "\t" + Escape(e.Path) + "\t" + e.Blob + "\t" + strconv.FormatInt(e.Size, 10) +
		"\t" + e.Modified.UTC().Format(time.RFC3339) + "\t" + Escape(e.Note)
}

// ParseLine reads a row line.
func ParseLine(line string) (Entry, error) {
	f := strings.Split(line, "\t")
	if len(f) != 7 {
		return Entry{}, fmt.Errorf("index row has %d fields, want 7", len(f))
	}
	size, err := strconv.ParseInt(f[4], 10, 64)
	if err != nil {
		return Entry{}, fmt.Errorf("index row size %q: %w", f[4], err)
	}
	mod, err := time.Parse(time.RFC3339, f[5])
	if err != nil {
		return Entry{}, fmt.Errorf("index row time %q: %w", f[5], err)
	}
	return Entry{State: f[0], Kind: f[1], Path: Unescape(f[2]), Blob: f[3], Size: size, Modified: mod, Note: Unescape(f[6])}, nil
}

// stateRank orders the states.
func stateRank(s string) int {
	switch s {
	case StateLive:
		return 0
	case StateTrash:
		return 1
	}
	return 2
}

// lineLess orders two row lines by state, then by path (as written), then by the whole line.
func lineLess(a, b string) bool {
	as, ap := lineKey(a)
	bs, bp := lineKey(b)
	if as != bs {
		return stateRank(as) < stateRank(bs)
	}
	if ap != bp {
		return ap < bp
	}
	return a < b
}

// lineKey returns the state and the escaped path of a row line.
func lineKey(l string) (state, path string) {
	i := strings.IndexByte(l, '\t')
	if i < 0 {
		return l, ""
	}
	state = l[:i]
	rest := l[i+1:]
	j := strings.IndexByte(rest, '\t')
	if j < 0 {
		return state, ""
	}
	rest = rest[j+1:]
	if k := strings.IndexByte(rest, '\t'); k >= 0 {
		rest = rest[:k]
	}
	return state, rest
}
