// @file board_test.go
// @description Tests whiteboard history: the version list counts live elements, the text of a snapshot is the board's text, and a restore outranks the live elements by version so every open board follows it, with Undo returning to the drawing before it.
package versions_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"drift/internal/testutil"
	"drift/internal/versions"
)

// el is a stored rectangle (or text when text is set) at the given version.
func el(id, color string, version int, deleted bool, text string) string {
	kind := "rectangle"
	if text != "" {
		kind = "text"
	}
	return fmt.Sprintf(`%q:{"id":%q,"type":%q,"x":10,"y":20,"width":50,"height":40,"strokeColor":%q,"text":%q,"version":%d,"versionNonce":%d,"isDeleted":%t,"updated":1}`,
		id, id, kind, color, text, version, 1000+version, deleted)
}

func board(files string, elements ...string) string {
	return `{"elements":{` + strings.Join(elements, ",") + `},"appState":{},"files":{` + files + `}}`
}

var (
	shaA = strings.Repeat("a", 64)
	shaB = strings.Repeat("b", 64)
)

type storedBoard struct {
	Elements map[string]map[string]any `json:"elements"`
	Files    map[string]any            `json:"files"`
}

func (w *pageWorld) boardOf(id string) storedBoard {
	w.t.Helper()
	rec, err := w.s.App.FindRecordById("items", id)
	if err != nil {
		w.t.Fatal(err)
	}
	var b storedBoard
	if err := json.Unmarshal([]byte(rec.GetString("doc")), &b); err != nil {
		w.t.Fatal(err)
	}
	return b
}

func (w *pageWorld) newBoard(name, doc string) string {
	w.t.Helper()
	b := testutil.CreateItem(w.t, w.s.App, w.ws, "", name, "whiteboard")
	w.save(b.Id, w.mila, doc)
	return b.Id
}

func TestBoardVersionsCountElementsAndShowTheBoardsText(t *testing.T) {
	w := newPageWorld(t)
	id := w.newBoard("Plan.dboard", board("", el("a", "#e03131", 1, false, ""), el("t", "#1e1e1e", 1, false, "Launch plan"), el("gone", "#1e1e1e", 3, true, "")))
	w.snapshot(id)

	list := w.list(id, "")
	if len(list.Versions) < 2 {
		t.Fatalf("a board has history like a page: %+v", list.Versions)
	}
	for _, v := range list.Versions {
		if v.Blocks != 2 {
			t.Errorf("version %s counts %d, want the 2 live elements", v.ID, v.Blocks)
		}
	}
	rec := w.do(http.MethodGet, "/api/items/"+id+"/versions/current/text", w.token, "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != "Launch plan" {
		t.Fatalf("text of a board: %d %q", rec.Code, rec.Body)
	}
	vid := list.Versions[1].ID
	rec = w.do(http.MethodGet, "/api/items/"+id+"/versions/"+vid+"/doc", w.token, "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"elements"`) {
		t.Fatalf("doc of a board snapshot: %d %s", rec.Code, rec.Body)
	}
}

func TestRestoringABoardOutranksTheLiveElementsAndCanBeUndone(t *testing.T) {
	w := newPageWorld(t)
	id := w.newBoard("Restore.dboard", board(`"f1":{"id":"f1","asset":"asset:`+shaA+`","mimeType":"image/png","created":1}`, el("a", "#e03131", 1, false, ""), el("b", "#2f9e44", 1, false, "")))
	w.snapshot(id)
	// Later: a is recolored (version 2), b is deleted (version 2), c is drawn, and an image is added.
	w.save(id, w.jo, board(`"f1":{"id":"f1","asset":"asset:`+shaA+`","mimeType":"image/png","created":1},"f2":{"id":"f2","asset":"asset:`+shaB+`","mimeType":"image/png","created":2}`, el("a", "#1971c2", 2, false, ""), el("b", "#2f9e44", 2, true, ""), el("c", "#7048e8", 1, false, "")))
	w.snapshot(id)

	old := w.list(id, "").Versions[2].ID // current, snapshot 2, snapshot 1
	rec := w.do(http.MethodPost, "/api/items/"+id+"/versions/"+old+"/restore", w.token, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)

	b := w.boardOf(id)
	version := func(id string) float64 { return b.Elements[id]["version"].(float64) }
	if b.Elements["a"]["strokeColor"] != "#e03131" || version("a") <= 2 {
		t.Errorf("a is back to red above the live version: %v", b.Elements["a"])
	}
	if b.Elements["b"]["isDeleted"] != false || version("b") <= 2 {
		t.Errorf("b is back, above its tombstone: %v", b.Elements["b"])
	}
	if b.Elements["c"]["isDeleted"] != true || version("c") <= 1 {
		t.Errorf("c, which the snapshot never had, is a tombstone with a bumped version: %v", b.Elements["c"])
	}
	if len(b.Files) != 2 {
		t.Errorf("images are never removed: %v", b.Files)
	}
	if b.Elements["a"]["versionNonce"] == nil || b.Elements["a"]["versionNonce"].(float64) == 1001 {
		t.Errorf("a restored element gets a fresh nonce: %v", b.Elements["a"])
	}

	// Undo returns to the drawing before the restore, again above the live versions.
	undo := w.do(http.MethodPost, "/api/items/"+id+"/versions/"+out["restorePoint"].(string)+"/restore", w.token, "")
	if undo.Code != http.StatusOK {
		t.Fatalf("undo: %d %s", undo.Code, undo.Body)
	}
	b = w.boardOf(id)
	if b.Elements["a"]["strokeColor"] != "#1971c2" || b.Elements["c"]["isDeleted"] != false || b.Elements["b"]["isDeleted"] != true {
		t.Errorf("undo should bring back blue a, live c and deleted b: %v", b.Elements)
	}
	if again := w.do(http.MethodPost, "/api/items/"+id+"/versions/"+old+"/restore", w.token, ""); again.Code != http.StatusOK {
		t.Errorf("a board can be restored to the same version twice: %d", again.Code)
	}
}

func TestRestoreBoardDocKeepsUnchangedElementsAsTheyAre(t *testing.T) {
	current := board("", el("a", "#e03131", 5, false, ""), el("b", "#2f9e44", 2, false, ""))
	snapshot := board("", el("a", "#e03131", 1, false, ""), el("b", "#000000", 1, false, ""))
	out, err := versions.RestoreBoardDoc([]byte(current), []byte(snapshot), time.UnixMilli(5000))
	if err != nil {
		t.Fatal(err)
	}
	var b storedBoard
	_ = json.Unmarshal(out, &b)
	if b.Elements["a"]["version"].(float64) != 5 {
		t.Errorf("an element equal in both is kept: %v", b.Elements["a"])
	}
	if b.Elements["b"]["strokeColor"] != "#000000" || b.Elements["b"]["version"].(float64) != 3 || b.Elements["b"]["updated"].(float64) != 5000 {
		t.Errorf("b restored at version 3: %v", b.Elements["b"])
	}
	if _, err := versions.RestoreBoardDoc([]byte(current), []byte(`{"elements":"x"}`), time.Now()); err == nil {
		t.Error("a damaged snapshot is refused")
	}
}
