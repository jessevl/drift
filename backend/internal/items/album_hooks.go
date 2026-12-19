// @file album_hooks.go
// @description The item hook of albums: validates the album document (a bad one is a 400 and nothing is saved) and writes a short description as the excerpt.
// Used by: hooks.go (create and update of an `album` item).
package items

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/albumdoc"
	"drift/internal/smart"
)

// prepareAlbum validates the document of an album. Its excerpt is "Album" for a manual one and the rule sentence for a
// smart one, so search and the Drive row subtitle have something to show.
func prepareAlbum(_ core.App, rec *core.Record) error {
	raw := strings.TrimSpace(docString(rec))
	if raw == "" || raw == "null" || raw == "{}" {
		raw = albumdoc.EmptyDoc // a new album with nothing sent is an empty manual one
		rec.Set("doc", raw)
	}
	doc, err := albumdoc.Parse([]byte(raw))
	if err != nil {
		return errInvalid("%v", err)
	}
	// Packages carry the photo list; what is stored never does (membership lives in album_items).
	if len(doc.Entries) > 0 {
		return errInvalid("album document: entries belong to packages only")
	}
	if doc.Kind == albumdoc.KindManual {
		rec.Set("excerpt", "Album")
		return nil
	}
	rules, err := doc.SmartDoc()
	if err != nil {
		return errInvalid("%v", err)
	}
	rec.Set("excerpt", "Smart album · "+smart.Sentence(rules, smart.Names{}))
	return nil
}
