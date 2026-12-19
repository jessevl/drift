// @file read.go
// @description Reads an index file (format v1): the header, then the rows.
// Used by: internal/restore (`drift tree --from-index`) and the tests.
package index

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
)

// Header is the header of an index file.
type Header struct {
	Version   int
	Workspace string // the name
	ID        string
	Written   string // RFC 3339, as written
	Mark      string // the change mark (a v1 header line readers may ignore)
}

// ErrNewerFormat is returned for an index file of a version this reader does not know.
var ErrNewerFormat = errors.New("index file has a newer format version")

// Read parses an index file. onHeader runs once, after the header lines and before the first row; it returns false to
// stop. onEntry runs for each row. Header lines it does not know are ignored.
func Read(r io.Reader, onHeader func(Header) (bool, error), onEntry func(Entry) error) error {
	br := bufio.NewReaderSize(r, 1<<20)
	var h Header
	sawFirst, headerDone := false, false
	for {
		line, err := br.ReadString('\n')
		if err != nil && err != io.EOF {
			return err
		}
		eof := err == io.EOF
		line = strings.TrimSuffix(line, "\n")
		switch {
		case line == "" && eof:
		case strings.HasPrefix(line, "#"):
			if !sawFirst {
				v, ok := strings.CutPrefix(line, "# drift index v")
				if !ok {
					return fmt.Errorf("not a Drift index file (first line %q)", line)
				}
				n, perr := strconv.Atoi(strings.TrimSpace(v))
				if perr != nil {
					return fmt.Errorf("index version %q: %w", v, perr)
				}
				if n > Version {
					return fmt.Errorf("%w (v%d, this Drift reads v%d)", ErrNewerFormat, n, Version)
				}
				h.Version, sawFirst = n, true
				break
			}
			if v, ok := strings.CutPrefix(line, "# workspace: "); ok {
				h.Workspace = Unescape(v)
			} else if v, ok := strings.CutPrefix(line, "# id: "); ok {
				h.ID = strings.TrimSpace(v)
			} else if v, ok := strings.CutPrefix(line, "# written: "); ok {
				h.Written = strings.TrimSpace(v)
			} else if v, ok := strings.CutPrefix(line, markHeader); ok {
				h.Mark = strings.TrimSpace(v)
			}
		case line == "":
		default:
			if !sawFirst {
				return errors.New("not a Drift index file (no header)")
			}
			if !headerDone {
				headerDone = true
				if ok, err := onHeader(h); err != nil || !ok {
					return err
				}
			}
			e, perr := ParseLine(line)
			if perr != nil {
				return perr
			}
			if err := onEntry(e); err != nil {
				return err
			}
		}
		if eof {
			break
		}
	}
	if !sawFirst {
		return errors.New("not a Drift index file (empty)")
	}
	if !headerDone {
		_, err := onHeader(h)
		return err
	}
	return nil
}
