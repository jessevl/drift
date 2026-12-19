// @file whiteboard_files_test.go
// @description Tests of the images ("files") of an element patch: added once, never replaced or removed.
package patch

import (
	"encoding/json"
	"testing"
)

const (
	fileSHA1 = "1111111111111111111111111111111111111111111111111111111111111111"
	fileSHA2 = "2222222222222222222222222222222222222222222222222222222222222222"
)

func TestFilesAreAddedAndNeverReplaced(t *testing.T) {
	first := json.RawMessage(`{"id":"f1","mimeType":"image/png","asset":"asset:` + fileSHA1 + `"}`)
	other := json.RawMessage(`{"id":"f1","mimeType":"image/png","asset":"asset:` + fileSHA2 + `"}`)
	second := json.RawMessage(`{"id":"f2","mimeType":"image/png","asset":"asset:` + fileSHA2 + `"}`)

	doc, err := ApplyElements(docOf(nil), ElementsBody{Files: map[string]json.RawMessage{"f1": first}})
	if err != nil {
		t.Fatal(err)
	}
	doc, err = ApplyElements(doc, ElementsBody{Files: map[string]json.RawMessage{"f1": other, "f2": second}})
	if err != nil {
		t.Fatal(err)
	}
	// A patch without files leaves them alone.
	doc, err = ApplyElements(doc, ElementsBody{})
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Files map[string]struct {
			Asset string `json:"asset"`
		} `json:"files"`
	}
	if err := json.Unmarshal(doc, &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Files) != 2 || got.Files["f1"].Asset != "asset:"+fileSHA1 || got.Files["f2"].Asset != "asset:"+fileSHA2 {
		t.Fatalf("files %+v", got.Files)
	}
}
