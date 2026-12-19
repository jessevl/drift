// @file smart_test.go
// @description Package round trip of a smart folder (`drift/smart` v1): write, read, same rules; a document that fails validation is refused by the reader.
package pkg

import (
	"bytes"
	"encoding/json"
	"errors"
	"testing"

	"drift/internal/smart"
	"drift/internal/types"
)

func TestSmartPackageRoundTrip(t *testing.T) {
	s := sample{doc: Document{Type: types.TypeSmart, Meta: json.RawMessage(`{"icon":null,"color":"#336699","cover":null,"tags":[]}`), Doc: json.RawMessage(smart.EmptyDoc)}, source: map[string][]byte{}}
	data := build(t, s)
	got, err := read(data)
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if got.Type != types.TypeSmart || !bytes.Equal(got.Doc, s.doc.Doc) || len(got.Assets) != 0 {
		t.Errorf("round trip changed the package: %+v", got)
	}
	size, err := Size(s.doc)
	if err != nil || size != int64(len(data)) {
		t.Errorf("Size() = %d (%v), Write produced %d bytes", size, err, len(data))
	}
}

func TestSmartPackageWithBadRulesIsRefused(t *testing.T) {
	bad := `{"version":1,"show":[],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"nope","op":"is"}]},` +
		`"display":{"view":"list","groupBy":"none","sortBy":"due","sortDir":"asc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
	s := sample{doc: Document{Type: types.TypeSmart, Meta: json.RawMessage(`{}`), Doc: json.RawMessage(bad)}, source: map[string][]byte{}}
	if _, err := read(build(t, s)); !errors.Is(err, ErrInvalidDoc) {
		t.Errorf("err = %v, want ErrInvalidDoc", err)
	}
}
