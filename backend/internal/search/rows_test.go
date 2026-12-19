// @file rows_test.go
// @description Tests that records of bases come back from /api/search only when `include=rows` asks for them, as their own group with the base, the record's name and a snippet, and never as items.
package search_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

func TestSearchFindsRowsOnlyWhenAsked(t *testing.T) {
	w := newWorld(t)
	folder := w.item("", "Projects", types.TypeFolder)
	base := w.item(folder.Id, "Launch.dbase", types.TypeBase)
	base.Set("doc", `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_note"],"fields":{"f_name":{"id":"f_name","name":"Name","type":"text"},"f_note":{"id":"f_note","name":"Note","type":"longText"}},"views":{},"viewOrder":[]}`)
	if err := w.s.App.Save(base); err != nil {
		t.Fatal(err)
	}
	_, err := w.s.App.DB().NewQuery(`INSERT INTO base_rows (id, created, updated, workspace, base, "order", data, search, deleted)
		VALUES ('rowrowrowrow001', '', '', {:ws}, {:b}, 'a0', '{"f_name":"Venue","f_note":"Call the zeppelin hangar"}', 'venue
call the zeppelin hangar', '')`).Bind(dbx.Params{"ws": w.ws.Id, "b": base.Id}).Execute()
	if err != nil {
		t.Fatal(err)
	}

	type rowsOnly struct {
		Items []json.RawMessage `json:"items"`
		Rows  []struct {
			ID        string `json:"id"`
			Base      string `json:"base"`
			BaseName  string `json:"baseName"`
			Title     string `json:"title"`
			FieldName string `json:"fieldName"`
			Snippet   string `json:"snippet"`
		} `json:"rows"`
	}
	get := func(query string) rowsOnly {
		t.Helper()
		rec := w.s.Get("/api/search?workspace="+w.ws.Id+"&"+query, w.token)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s = %d %s", query, rec.Code, rec.Body.String())
		}
		var out rowsOnly
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}
	if out := get("q=zeppelin&include=names,content,tasks,rows"); len(out.Rows) != 1 || out.Rows[0].Title != "Venue" || out.Rows[0].BaseName != "Launch" ||
		out.Rows[0].FieldName != "Note" || out.Rows[0].Snippet != "Call the <mark>zeppelin</mark> hangar" || len(out.Items) != 0 {
		t.Fatalf("rows = %+v", out)
	}
	if out := get("q=zeppelin"); len(out.Rows) != 0 {
		t.Errorf("rows came without include=rows: %+v", out.Rows)
	}
	if out := get("q=zeppelin&include=names"); len(out.Rows) != 0 {
		t.Errorf("a typing-time search got rows: %+v", out.Rows)
	}
	if out := get("q=zeppelin&include=rows&scope=" + folder.Id); len(out.Rows) != 1 {
		t.Errorf("a folder scope lost the rows of its base: %+v", out.Rows)
	}
	other := w.item("", "Elsewhere", types.TypeFolder)
	if out := get("q=zeppelin&include=rows&scope=" + other.Id); len(out.Rows) != 0 {
		t.Errorf("another folder found the rows: %+v", out.Rows)
	}
	if code, _ := w.search(w.other, map[string][]string{"q": {"zeppelin"}, "include": {"rows"}}); code != http.StatusForbidden {
		t.Errorf("an outsider searched: %d", code)
	}
}
