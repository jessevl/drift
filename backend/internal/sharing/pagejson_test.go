// @file pagejson_test.go
// @description Tests for turning a page document into public blocks: an inline file left by a PDF block of an older page.
package sharing

import "testing"

func TestBuildBlocksInlineFileEmbed(t *testing.T) {
	sha := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	doc := `{"b":{"id":"b","type":"ItemEmbed","meta":{"order":0,"depth":0},"value":[{"id":"e","type":"item-embed","children":[{"text":""}],"props":{"itemId":"","src":"asset:` + sha + `","name":"spec.pdf"}}]}}`
	res := pageResolver{
		Asset: func(s string) string { return "/blob/" + s },
		Item:  func(string) (EmbedJSON, bool) { return EmbedJSON{}, false },
	}
	blocks := BuildBlocks(doc, res)
	if len(blocks) != 1 {
		t.Fatalf("got %d blocks, want 1", len(blocks))
	}
	if b := blocks[0]; b.Type != "file" || b.Src != "/blob/"+sha || b.Name != "spec.pdf" {
		t.Fatalf("got %+v, want a file block for the asset named spec.pdf", b)
	}
}
