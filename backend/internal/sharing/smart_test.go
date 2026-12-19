// @file smart_test.go
// @description A smart folder cannot be shared with a public link in v1: a link has no viewer to answer the question for, and "share the question, not the answers" is for members.
package sharing_test

import (
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/smart"
	"drift/internal/testutil"
)

func TestSmartFoldersRefusePublicLinks(t *testing.T) {
	w := newWorld(t, generous())
	col, err := w.s.App.FindCollectionByNameOrId("items")
	if err != nil {
		t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("name", "Needs me.dsmart")
	rec.Set("type", "smart")
	rec.Set("doc", smart.EmptyDoc)
	if err := w.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	res := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + rec.Id + "/shares", Token: w.owner, Body: `{}`})
	if res.Code != http.StatusBadRequest || !strings.Contains(res.Body.String(), "Smart folders can't be shared with a public link yet") {
		t.Errorf("status %d: %s", res.Code, res.Body.String())
	}
}
