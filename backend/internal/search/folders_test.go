// @file folders_test.go
// @description A result names the folders above it, outermost first, so the palette can say where a file lives.
package search_test

import (
	"encoding/json"
	"net/url"
	"reflect"
	"testing"

	"drift/internal/types"
)

func TestResultsNameTheirFolders(t *testing.T) {
	w := newWorld(t)
	clients := w.item("", "Clients", types.TypeFolder)
	noord := w.item(clients.Id, "Studio Noord", types.TypeFolder)
	w.page(noord.Id, "Contract draft", "terms")
	rec := w.s.Get("/api/search?"+url.Values{"q": {"Contract"}, "workspace": {w.ws.Id}}.Encode(), w.token)
	var out struct {
		Items []struct {
			Name    string   `json:"name"`
			Folders []string `json:"folders"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Items) == 0 {
		t.Fatalf("search: %v %s", err, rec.Body.String())
	}
	if got := out.Items[0].Folders; !reflect.DeepEqual(got, []string{"Clients", "Studio Noord"}) {
		t.Errorf("folders = %v, want [Clients Studio Noord]", got)
	}
}
