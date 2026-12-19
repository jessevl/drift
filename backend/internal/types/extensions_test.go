// @file extensions_test.go
// @description The d-prefixed extensions are the only native ones: old names are plain files, and the page folder extension comes from the registry.
package types

import "testing"

func TestOldExtensionsAreJustPlainFiles(t *testing.T) {
	for _, name := range []string{"a.page", "a.tasks", "a.whiteboard", "a.dpages", "a.sheet"} {
		if got := FromName(name); got != TypeFile {
			t.Errorf("FromName(%q) = %q, want file", name, got)
		}
	}
	if got := PageFolderExtension(); got != ".dpages" {
		t.Errorf("PageFolderExtension() = %q", got)
	}
}
