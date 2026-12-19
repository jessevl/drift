// @file export_names_test.go
// @description Tests that exports of display values name members, related rows and pages instead of writing their ids, that raw exports keep the ids, and that nothing outside the workspace is named.
package bases_test

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/testutil"
	"drift/internal/types"
)

const clientsDoc = `{"version":1,"primaryField":"c_name","fieldOrder":["c_name"],"fields":{"c_name":{"id":"c_name","name":"Client","type":"text"}},
"views":{"v_grid":{"id":"v_grid","name":"Grid","type":"grid","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{}}},"viewOrder":["v_grid"],"autoSeq":1}`

func namedOrdersDoc(clients string) string {
	return `{"version":1,"primaryField":"o_name","fieldOrder":["o_name","o_client","o_owner","o_page"],"fields":{
 "o_name":{"id":"o_name","name":"Order","type":"text"},
 "o_client":{"id":"o_client","name":"Client","type":"relation","config":{"target":"` + clients + `"}},
 "o_owner":{"id":"o_owner","name":"Owner","type":"member","config":{"multiple":true}},
 "o_page":{"id":"o_page","name":"Notes","type":"page"}},
"views":{"v_grid":{"id":"v_grid","name":"Grid","type":"grid","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{}}},"viewOrder":["v_grid"],"autoSeq":1}`
}

func TestDisplayExportsNameMembersRowsAndPages(t *testing.T) {
	w := newWorld(t)
	clients := w.newBase("Clients.dbase", clientsDoc)
	w.base = clients
	w.apply(bases.Op{Op: "create", ID: "cccccccccccccc1", Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "aa"))}})
	orders := w.newBase("Orders.dbase", namedOrdersDoc(clients.Id))
	w.base = orders

	col, _ := w.s.App.FindCollectionByNameOrId("items")
	page := core.NewRecord(col)
	page.Set("workspace", w.ws.Id)
	page.Set("name", "Kickoff.dpage")
	page.Set("type", types.TypePage)
	page.Set("createdBy", w.user.Id)
	if err := w.s.App.Save(page); err != nil {
		t.Fatal(err)
	}
	outsider := testutil.CreateUser(t, w.s.App, "stranger@example.com")
	w.apply(bases.Op{Op: "create", ID: "oooooooooooooo1", Cells: map[string]bases.CellIn{
		"o_name":   cell("O-1", hlc(1, "aa")),
		"o_client": cell([]string{"cccccccccccccc1"}, hlc(1, "aa")),
		"o_owner":  cell([]string{w.user.Id}, hlc(1, "aa")),
		"o_page":   cell(page.Id, hlc(1, "aa")),
	}})
	// Someone who left the workspace: the write path refuses new non-members, so the old id is put in place directly.
	if _, err := w.s.App.DB().NewQuery("UPDATE base_rows SET data = json_set(data, '$.o_owner', json_array({:a}, {:b})) WHERE id = 'oooooooooooooo1'").
		Bind(dbx.Params{"a": w.user.Id, "b": outsider.Id}).Execute(); err != nil {
		t.Fatal(err)
	}

	code, csv := w.get("/api/bases/"+orders.Id+"/export?format=csv", w.member)
	if code != http.StatusOK {
		t.Fatalf("csv: %d %s", code, csv)
	}
	want := `O-1,Acme,"member@example.com, ` + outsider.Id + `",Kickoff`
	if !strings.Contains(csv, want) {
		t.Fatalf("csv does not name the ids (want %q):\n%s", want, csv)
	}
	_, js := w.get("/api/bases/"+orders.Id+"/export?format=json", w.member)
	if !strings.Contains(js, `"Client":["Acme"]`) || !strings.Contains(js, `"Notes":"Kickoff"`) {
		t.Fatalf("json does not name the ids:\n%s", js)
	}
	_, raw := w.get("/api/bases/"+orders.Id+"/export?format=csv&values=raw", w.member)
	if !strings.Contains(raw, "cccccccccccccc1") || !strings.Contains(raw, w.user.Id) || !strings.Contains(raw, page.Id) {
		t.Fatalf("raw export lost the ids:\n%s", raw)
	}
}
