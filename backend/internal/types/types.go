// @file types.go
// @description Item type lookups: by type, by extension, display names. The table itself is generated from shared/item-types.json.
// Used by: internal/types/pkg and the item domain.
package types

import "strings"

// ByType returns the definition for an item type.
func ByType(t string) (Def, bool) {
	for _, d := range defs {
		if d.Type == t {
			return d, true
		}
	}
	return Def{}, false
}

// ByExtension returns the native type that owns the extension (with or without the leading dot), ignoring case.
// Folders and plain files have no extension, so they are never returned.
func ByExtension(ext string) (Def, bool) {
	ext = strings.ToLower(ext)
	if ext == "" {
		return Def{}, false
	}
	if !strings.HasPrefix(ext, ".") {
		ext = "." + ext
	}
	for _, d := range defs {
		if d.Extension != "" && d.Extension == ext {
			return d, true
		}
	}
	return Def{}, false
}

// PageFolderExtension is the extension of a page with subpages (".dpages"), from the page type's containerExtension.
func PageFolderExtension() string {
	d, _ := ByType(TypePage)
	return d.ContainerExt
}

// ByFormat returns the native type whose package format id matches ("drift/page").
func ByFormat(format string) (Def, bool) {
	if format == "" {
		return Def{}, false
	}
	for _, d := range defs {
		if d.Format == format {
			return d, true
		}
	}
	return Def{}, false
}

// FromName infers a type from a file name: a native extension gives that type, anything else is a plain file.
// Folders cannot be inferred from a name.
func FromName(name string) string {
	if d, ok := nativeByName(name); ok {
		return d.Type
	}
	return TypeFile
}

// DisplayName is the name without the native extension ("Budget.dpage" -> "Budget"). Other names are returned unchanged.
func DisplayName(name string) string {
	if d, ok := nativeByName(name); ok {
		return name[:len(name)-len(d.Extension)]
	}
	return name
}

// IsNative reports whether items of the type keep their content in the database (storage "doc").
func IsNative(t string) bool {
	d, ok := ByType(t)
	return ok && d.Storage == "doc"
}

// nativeByName matches the name's suffix against the native extensions, ignoring ASCII case.
// Byte-wise on purpose: Unicode case folding can change lengths (the Kelvin sign folds to "k"),
// which would make the slice in DisplayName cut the wrong bytes.
func nativeByName(name string) (Def, bool) {
	for _, d := range defs {
		if d.Extension != "" && len(name) > len(d.Extension) && hasSuffixASCIIFold(name, d.Extension) {
			return d, true
		}
	}
	return Def{}, false
}

// hasSuffixASCIIFold reports whether s ends with suffix, where suffix is lower-case ASCII.
func hasSuffixASCIIFold(s, suffix string) bool {
	tail := s[len(s)-len(suffix):]
	for i := 0; i < len(suffix); i++ {
		c := tail[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		if c != suffix[i] {
			return false
		}
	}
	return true
}
