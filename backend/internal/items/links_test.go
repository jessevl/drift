// @file links_test.go
// @description Tests the links index: which ids a document yields, and that item_links follows the document through create, update, patch-style saves and copy.
package items

import (
	"fmt"
	"reflect"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

const (
	idA = "aaaaaaaaaaaaaaa"
	idB = "bbbbbbbbbbbbbbb"
	idC = "ccccccccccccccc"
)

func linkDoc(links map[string]string) string {
	out := ""
	i := 0
	for typ, id := range links {
		if i > 0 {
			out += ","
		}
		prop := "linkedId"
		if typ == "item-embed" {
			prop = "itemId"
		}
		out += fmt.Sprintf(`"b%d":{"type":"X","value":[{"type":%q,"props":{%q:%q}}]}`, i, typ, prop, id)
		i++
	}
	return "{" + out + "}"
}

func TestLinkTargetsReadsLinksAndEmbedsAnywhereInTheDocument(t *testing.T) {
	doc := `{"b1":{"value":[{"type":"internal-link","props":{"linkedId":"` + idB + `"}}]},
	  "b2":{"value":[{"type":"item-embed","props":{"itemId":"` + idA + `","display":"card"}}]},
	  "b3":{"value":[{"type":"internal-link","props":{"linkedId":"` + idB + `"}}]},
	  "t":{"children":[{"type":"internal-link","props":{"linkedId":"not an id"}},{"type":"paragraph","props":{"linkedId":"` + idC + `"}}]}}`
	got := LinkTargets(doc)
	if want := []string{idA, idB}; !reflect.DeepEqual(got, want) {
		t.Fatalf("LinkTargets = %v, want %v", got, want)
	}
	task := `{"b":{"value":[{"type":"internal-link","props":{"taskId":"` + idC + `","linkedId":""}}]}}`
	if got := LinkTargets(task); !reflect.DeepEqual(got, []string{idC}) {
		t.Fatalf("a task mention = %v, want [%s]", got, idC)
	}
	if LinkTargets(`not json internal-link`) != nil || LinkTargets("") != nil {
		t.Fatal("invalid or empty documents have no links")
	}
}

func (w *world) linksOf(source string) []string {
	w.t.Helper()
	var targets []string
	if err := w.app.DB().NewQuery("SELECT target FROM item_links WHERE source = {:s} ORDER BY target").Bind(dbx.Params{"s": source}).Column(&targets); err != nil {
		w.t.Fatal(err)
	}
	return targets
}

func TestSavingADocumentKeepsItsLinkRowsExact(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Doc.dpage", types.TypePage)
	if got := w.linksOf(page.Id); len(got) != 0 {
		t.Fatalf("a new page has links: %v", got)
	}

	w.setDoc(page.Id, linkDoc(map[string]string{"internal-link": idA, "item-embed": idB}))
	if got, want := w.linksOf(page.Id), []string{idA, idB}; !reflect.DeepEqual(got, want) {
		t.Fatalf("links after the first save = %v, want %v", got, want)
	}

	// A later save replaces the set: B stays, A goes, C comes.
	w.setDoc(page.Id, linkDoc(map[string]string{"internal-link": idC, "item-embed": idB}))
	if got, want := w.linksOf(page.Id), []string{idB, idC}; !reflect.DeepEqual(got, want) {
		t.Fatalf("links after the second save = %v, want %v", got, want)
	}

	w.setDoc(page.Id, `{}`)
	if got := w.linksOf(page.Id); len(got) != 0 {
		t.Fatalf("links remain after the blocks went: %v", got)
	}
}

func TestTaskListsAndWhiteboardsHaveLinksToo(t *testing.T) {
	w := newWorld(t)
	list := w.add("", "List.tasks", types.TypeTasks)
	board := w.add("", "Board.whiteboard", types.TypeWhiteboard)
	doc := linkDoc(map[string]string{"item-embed": idA})
	w.setDoc(list.Id, doc)
	w.setDoc(board.Id, doc)
	for _, id := range []string{list.Id, board.Id} {
		if got := w.linksOf(id); !reflect.DeepEqual(got, []string{idA}) {
			t.Fatalf("links of %s = %v", id, got)
		}
	}
}

func TestCopiesAndPurgesFollowTheirDocuments(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Doc.dpage", types.TypePage)
	w.setDoc(page.Id, linkDoc(map[string]string{"internal-link": idA}))

	copies, err := Copy(w.app, "", []string{page.Id}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := w.linksOf(copies[0]); !reflect.DeepEqual(got, []string{idA}) {
		t.Fatalf("the copy's links = %v", got)
	}

	if err := deleteByID(w, copies[0]); err != nil {
		t.Fatal(err)
	}
	if got := w.linksOf(copies[0]); len(got) != 0 {
		t.Fatalf("rows outlive their source: %v", got)
	}
}

func deleteByID(w *world, id string) error {
	rec, err := w.app.FindRecordById("items", id)
	if err != nil {
		return err
	}
	return w.app.Delete(rec)
}

func TestLinkTargetsReadsInlineTextLinksToItems(t *testing.T) {
	doc := `{"b1":{"value":[{"type":"paragraph","children":[{"text":"see "},{"type":"link","props":{"url":"/i/` + idB + `"},"children":[{"text":"B"}]},{"type":"link","props":{"url":"https://example.com/i/` + idC + `"},"children":[{"text":"x"}]}]}]}}`
	if got := LinkTargets(doc); !reflect.DeepEqual(got, []string{idB}) {
		t.Fatalf("LinkTargets = %v, want only the inline /i/ link", got)
	}
}
