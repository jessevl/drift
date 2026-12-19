// @file names.go
// @description Item name rules shared by the whole server: validation, native extension handling, and conflict suffixes.
// Used by: item domain, uploads, WebDAV, importer.
package types

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// MaxNameBytes is the longest allowed item name, extension included (the common filesystem limit).
const MaxNameBytes = 255

// Name errors, for errors.Is.
var (
	ErrNameEmpty    = errors.New("name is empty")
	ErrNameTooLong  = errors.New("name is longer than 255 bytes")
	ErrNameInvalid  = errors.New("name contains a forbidden character")
	ErrNameReserved = errors.New("name is reserved")
	ErrNameUTF8     = errors.New("name is not valid UTF-8")
)

// NormalizeName applies the name rules for an item of the given type and returns the name to store:
//   - surrounding whitespace is trimmed
//   - "/", "\" and control characters are rejected, as are the names "." and ".."
//   - native types end in their extension; a missing one is appended, a differently cased one is canonicalised
//   - the result is at most 255 bytes
//
// The length is checked after the extension is appended, so a name that fits only without it is rejected.
func NormalizeName(itemType, name string) (string, error) {
	name = strings.TrimFunc(name, unicode.IsSpace)
	if name == "" {
		return "", ErrNameEmpty
	}
	if !utf8.ValidString(name) {
		return "", ErrNameUTF8
	}
	if name == "." || name == ".." {
		return "", fmt.Errorf("%w: %q", ErrNameReserved, name)
	}
	for _, r := range name {
		if r == '/' || r == '\\' || unicode.IsControl(r) {
			return "", fmt.Errorf("%w: %q", ErrNameInvalid, r)
		}
	}

	if def, ok := ByType(itemType); ok && def.Extension != "" {
		if d, native := nativeByName(name); native && d.Type == itemType {
			name = name[:len(name)-len(def.Extension)] + def.Extension
		} else {
			name += def.Extension
		}
	}

	if len(name) > MaxNameBytes {
		return "", ErrNameTooLong
	}
	return name, nil
}

// Suffix returns the name with a conflict counter before the extension: Suffix("a.pdf", 2) is "a (2).pdf".
// An existing counter is replaced, so Suffix("a (2).pdf", 3) is "a (3).pdf". n below 2 returns the name unchanged.
// The extension is the native extension if there is one, else the last dot (dotfiles have none).
// Use SuffixFor when the item type is known: folder names such as "v1.2" have no extension.
func Suffix(name string, n int) string {
	return SuffixFor(FromName(name), name, n)
}

// SuffixFor is Suffix with the item type known: folders never have an extension.
// The base is shortened (on a character boundary) when the result would exceed MaxNameBytes.
func SuffixFor(itemType, name string, n int) string {
	if n < 2 {
		return name
	}
	base, ext := splitExtension(itemType, name)
	base = stripCounter(base)
	suffix := " (" + strconv.Itoa(n) + ")"

	if over := len(base) + len(suffix) + len(ext) - MaxNameBytes; over > 0 {
		cut := len(base) - over
		for cut > 0 && !utf8.RuneStart(base[cut]) {
			cut--
		}
		base = strings.TrimRightFunc(base[:max(cut, 0)], unicode.IsSpace)
	}
	return base + suffix + ext
}

// splitExtension separates the extension that Suffix must keep at the end of the name.
func splitExtension(itemType, name string) (base, ext string) {
	switch {
	case itemType == TypeFolder:
		return name, ""
	case itemType != TypeFile:
		if d, ok := nativeByName(name); ok {
			return name[:len(name)-len(d.Extension)], name[len(name)-len(d.Extension):]
		}
	}
	dot := strings.LastIndexByte(name, '.')
	if dot <= 0 || dot == len(name)-1 { // no dot, a dotfile (".env"), or a trailing dot
		return name, ""
	}
	return name[:dot], name[dot:]
}

// stripCounter removes a trailing " (N)" from base.
func stripCounter(base string) string {
	if !strings.HasSuffix(base, ")") {
		return base
	}
	open := strings.LastIndex(base, " (")
	if open < 0 {
		return base
	}
	digits := base[open+2 : len(base)-1]
	if digits == "" {
		return base
	}
	for _, r := range digits {
		if r < '0' || r > '9' {
			return base
		}
	}
	return base[:open]
}
