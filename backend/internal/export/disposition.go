// @file disposition.go
// @description File name sanitizing and Content-Disposition header values that are safe for any file name.
// Ported from planneer@a73f6b2:backend/export.go (sanitizeFilename, safeContentDisposition), hardened for blob downloads.
//
// Used by: downloads, the workspace export and blob downloads (internal/blobs).
package export

import (
	"net/url"
	"strings"
)

// ContentDisposition builds `inline|attachment; filename="ascii"; filename*=UTF-8”escaped`. Quotes, backslashes,
// control characters and path separators are removed from the ASCII fallback so the header cannot be broken out of.
func ContentDisposition(disposition, name string) string {
	var ascii strings.Builder
	for _, r := range name {
		switch {
		case r < 0x20 || r == 0x7f || r > 0x7e || r == '"' || r == '\\' || r == '/' || r == ';':
			ascii.WriteByte('_')
		default:
			ascii.WriteRune(r)
		}
	}
	fallback := strings.Trim(ascii.String(), " ")
	if fallback == "" {
		fallback = "download"
	}
	out := disposition + `; filename="` + fallback + `"`
	if fallback != name {
		out += "; filename*=UTF-8''" + url.PathEscape(strings.Map(func(r rune) rune {
			if r < 0x20 || r == 0x7f {
				return -1
			}
			return r
		}, name))
	}
	return out
}

// InlineDisposition says whether a type may be shown in the browser ("inline") or must download ("attachment").
// Scriptable types (HTML, SVG) never render inline.
func InlineDisposition(mime string) string {
	mime = strings.ToLower(strings.TrimSpace(strings.SplitN(mime, ";", 2)[0]))
	switch {
	case mime == "image/svg+xml":
		return "attachment"
	case strings.HasPrefix(mime, "image/"), strings.HasPrefix(mime, "video/"), strings.HasPrefix(mime, "audio/"), mime == "application/pdf", mime == "text/plain":
		return "inline"
	}
	return "attachment"
}

// SanitizeFilename makes a title usable as a file name: control characters are removed (they would allow header
// injection), characters that file systems reject become "-", and the result is trimmed and limited to 100 bytes.
// An empty result becomes "export".
func SanitizeFilename(name string) string {
	var cleaned strings.Builder
	for _, r := range name {
		if r >= 32 && r != 127 {
			cleaned.WriteRune(r)
		}
	}
	result := cleaned.String()
	for _, char := range []string{"/", "\\", ":", "*", "?", "\"", "<", ">", "|"} {
		result = strings.ReplaceAll(result, char, "-")
	}
	result = strings.Trim(result, " .")
	if len(result) > 100 {
		result = strings.ToValidUTF8(result[:100], "")
	}
	if result == "" {
		result = "export"
	}
	return result
}
