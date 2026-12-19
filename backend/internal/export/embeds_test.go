// @file embeds_test.go
// @description Tests the markdown export of tables and embedded items: a simple table becomes a GFM table, an embedded base becomes a link line plus its first 20 rows, other embeds a link line, and a deleted or foreign item is left out. Also checks that a table's cell text is searchable (docText) and an embedded base adds none.
package export_test

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/export"
	"drift/internal/preview"
	"drift/internal/types"
)

func tableBlock(order int, headerRow bool, rows ...[]string) string {
	var rowJSON []string
	for _, r := range rows {
		var cells []string
		for _, c := range r {
			cells = append(cells, fmt.Sprintf(`{"type":"table-data-cell","props":{"width":200},"children":[{"text":%q}]}`, c))
		}
		rowJSON = append(rowJSON, `{"type":"table-row","children":[`+strings.Join(cells, ",")+`]}`)
	}
	return fmt.Sprintf(`{"type":"AdvancedTable","meta":{"order":%d},"value":[{"id":"t","type":"table","props":{"headerRow":%t},"children":[%s]}]}`, order, headerRow, strings.Join(rowJSON, ","))
}

func embedBlock(order int, itemID string) string {
	return fmt.Sprintf(`{"type":"ItemEmbed","meta":{"order":%d},"value":[{"id":"e%d","type":"item-embed","children":[{"text":""}],"props":{"itemId":%q,"display":"card"}}]}`, order, order, itemID)
}

func TestMarkdownExportOfASimpleTable(t *testing.T) {
	doc := `{"a":` + tableBlock(0, true, []string{"Item", "Qty"}, []string{"Apples | pears", "5"}, []string{"Plums\nfigs", "3"}) + `,"b":` + tableBlock(1, false, []string{"x", "y"}) + `}`
	got := export.PageMarkdown("Plan", doc)
	want := "# Plan\n\n| Item | Qty |\n| --- | --- |\n| Apples \\| pears | 5 |\n| Plums<br>figs | 3 |\n\n|  |  |\n| --- | --- |\n| x | y |\n"
	if got != want {
		t.Errorf("markdown =\n%q\nwant\n%q", got, want)
	}
}

func TestMarkdownExportOfEmbeddedBases(t *testing.T) {
	w := newWorld(t)
	base := w.item("", "Budget.dbase", types.TypeBase)
	w.setDoc(base, `{"version":1,"primaryField":"f1","fieldOrder":["f1","f2","f3","f4"],"fields":{
		"f1":{"id":"f1","name":"Item","type":"text","config":{}},
		"f2":{"id":"f2","name":"Qty","type":"number","config":{}},
		"f3":{"id":"f3","name":"State","type":"select","config":{"options":[{"id":"o1","name":"Open"},{"id":"o2","name":"Done"}]}},
		"f4":{"id":"f4","name":"Gone","type":"text","config":{},"deleted":true}},"views":{},"viewOrder":[],"autoSeq":1}`)
	collection, err := w.s.App.FindCollectionByNameOrId("base_rows")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 25; i++ {
		row := core.NewRecord(collection)
		row.Set("workspace", w.ws.Id)
		row.Set("base", base.Id)
		row.Set("order", fmt.Sprintf("a%02d", i))
		row.Set("data", fmt.Sprintf(`{"f1":"Item %d","f2":%d,"f3":"o%d","f4":"hidden"}`, i+1, (i+1)*5, i%2+1))
		if err := w.s.App.Save(row); err != nil {
			t.Fatal(err)
		}
	}
	gone := w.item("", "Old.dbase", types.TypeBase)
	w.s.App.Delete(gone) //nolint:errcheck // a hard delete: the embed must find nothing
	note := w.item("", "Notes.dpage", types.TypePage)

	page := w.item("", "Host.dpage", types.TypePage)
	w.setDoc(page, `{"a":`+embedBlock(0, base.Id)+`,"b":`+embedBlock(1, note.Id)+`,"c":`+embedBlock(2, gone.Id)+`,"d":`+embedBlock(3, "nope")+`}`)

	code, _, body := w.get("/api/items/"+page.Id+"/download?format=md", w.token)
	if code != http.StatusOK {
		t.Fatalf("download md = %d\n%s", code, body)
	}
	got := string(body)
	if !strings.Contains(got, "[Budget](drift://item/"+base.Id+")\n\n| Item | Qty | State |\n| --- | --- | --- |\n| Item 1 | 5 | Open |\n| Item 2 | 10 | Done |") {
		t.Errorf("embedded base missing:\n%s", got)
	}
	if rows := len(regexp.MustCompile(`\| Item \d+ `).FindAllString(got, -1)); rows != 20 {
		t.Errorf("listed %d rows, want the first 20", rows)
	}
	if strings.Contains(got, "Item 21") || strings.Contains(got, "hidden") || strings.Contains(got, "Gone") {
		t.Errorf("a row past the 20th or a deleted field leaked:\n%s", got)
	}
	if !strings.Contains(got, "[Notes](drift://item/"+note.Id+")") {
		t.Errorf("link line for a page embed missing:\n%s", got)
	}
	if strings.Contains(got, gone.Id) || strings.Contains(got, "nope") {
		t.Errorf("a deleted or unknown embed was exported:\n%s", got)
	}

	// Another workspace's item is never named in this page's export.
	if embed, ok := export.NewEmbedLookup(w.s.App.DB(), "otherworkspace")(base.Id); ok {
		t.Errorf("an item of another workspace was found: %+v", embed)
	}
}

func TestSearchTextHasTableCellsAndNoEmbeddedBase(t *testing.T) {
	doc := `{"a":` + tableBlock(0, false, []string{"Apples", "5"}) + `,"b":` + embedBlock(1, "someBaseId") + `}`
	text := preview.ExtractBodyText(doc)
	if !strings.Contains(text, "Apples") || !strings.Contains(text, "5") {
		t.Errorf("table cell text missing from %q", text)
	}
	if strings.Contains(text, "someBaseId") {
		t.Errorf("an embed added text: %q", text)
	}
}
