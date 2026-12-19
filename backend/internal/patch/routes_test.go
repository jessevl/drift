// @file routes_test.go
// @description Tests the patch endpoints over HTTP: access, types, resulting documents, derived fields, counters and assets.
package patch_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/patch"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/workspaces"
)

type world struct {
	t                *testing.T
	s                *testutil.Server
	member, outsider string
	ws               *core.Record
}

func newWorld(t *testing.T) *world {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			patch.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	return &world{t: t, s: s, member: testutil.Token(t, member), outsider: testutil.Token(t, outsider),
		ws: testutil.CreateWorkspace(t, s.App, member, "Team")}
}

func (w *world) call(method, url, token, body string) (int, map[string]any) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (w *world) doc(id string) map[string]json.RawMessage {
	w.t.Helper()
	rec, err := w.s.App.FindRecordById("items", id)
	if err != nil {
		w.t.Fatal(err)
	}
	var doc map[string]json.RawMessage
	if raw := rec.GetString("doc"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &doc); err != nil {
			w.t.Fatal(err)
		}
	}
	return doc
}

const blockA = `{"type":"Paragraph","value":[{"children":[{"text":"hello patched world"}]}],"meta":{"order":0}}`

func TestPagePatchAppliesBlocksOrderDeletionAndTables(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Doc.dpage", types.TypePage)
	url := "/api/items/" + page.Id + "/patch"

	code, resp := w.call("PATCH", url, w.member, `{"blocks":{"a":`+blockA+`,"b":{"type":"Paragraph","value":[],"meta":{"order":1}}}}`)
	if code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}
	if _, has := resp["doc"]; has {
		t.Error("the response carries the document")
	}
	if got := w.doc(page.Id); len(got) != 2 {
		t.Fatalf("doc = %v", got)
	}

	if code, resp = w.call("PATCH", url, w.member, `{"blockOrders":{"a":7},"deleted":["b"]}`); code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}
	got := w.doc(page.Id)
	if len(got) != 1 || !strings.Contains(string(got["a"]), `"order":7`) {
		t.Fatalf("doc = %s", got["a"])
	}

	table := `{"type":"AdvancedTable","value":[{"id":"e","type":"advanced-table","props":{},"children":[]}],"meta":{"order":2}}`
	body := `{"blocks":{"t":` + table + `}}`
	if code, resp = w.call("PATCH", url, w.member, body); code != http.StatusOK {
		t.Fatalf("table = %d %v", code, resp)
	}
	if code, resp = w.call("PATCH", url, w.member, `{"blocks":{"t:row:r1":{"id":"r1","children":[]},"t:meta":{"cols":3}}}`); code != http.StatusOK {
		t.Fatalf("table rows = %d %v", code, resp)
	}
	if s := string(w.doc(page.Id)["t"]); !strings.Contains(s, `"r1"`) || !strings.Contains(s, `"cols":3`) {
		t.Fatalf("table = %s", s)
	}
}

func TestPagePatchRederivesFieldsSizeAndAssetsInOneSave(t *testing.T) {
	w := newWorld(t)
	folder := testutil.CreateItem(t, w.s.App, w.ws, "", "Docs", types.TypeFolder)
	page := testutil.CreateItem(t, w.s.App, w.ws, folder.Id, "Doc.dpage", types.TypePage)
	sha := strings.Repeat("ab", 32)
	image := `{"type":"Image","value":[{"props":{"src":"asset:` + sha + `"},"children":[{"text":""}]}],"meta":{"order":1}}`

	code, resp := w.call("PATCH", "/api/items/"+page.Id+"/patch", w.member, `{"blocks":{"a":`+blockA+`,"img":`+image+`}}`)
	if code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}

	reloaded, _ := w.s.App.FindRecordById("items", page.Id)
	if !strings.Contains(reloaded.GetString("docText"), "patched world") {
		t.Errorf("docText = %q", reloaded.GetString("docText"))
	}
	if reloaded.GetString("excerpt") == "" {
		t.Error("excerpt not derived")
	}
	size := int64(len(reloaded.GetString("doc")))
	if int64(reloaded.GetInt("size")) != size || size == 0 {
		t.Errorf("size = %d, doc length %d", reloaded.GetInt("size"), size)
	}
	parent, _ := w.s.App.FindRecordById("items", folder.Id)
	if int64(parent.GetInt("size")) != size {
		t.Errorf("folder size = %d, want %d", parent.GetInt("size"), size)
	}
	var linked int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_assets WHERE item = {:i}").Bind(dbx.Params{"i": page.Id}).Row(&linked)
	if linked != 1 {
		t.Errorf("item_assets rows = %d, want 1", linked)
	}

	// Removing the block releases the asset and shrinks the totals again.
	if code, resp = w.call("PATCH", "/api/items/"+page.Id+"/patch", w.member, `{"deleted":["img"]}`); code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_assets WHERE item = {:i}").Bind(dbx.Params{"i": page.Id}).Row(&linked)
	if linked != 0 {
		t.Errorf("item_assets rows after delete = %d", linked)
	}
	parent, _ = w.s.App.FindRecordById("items", folder.Id)
	reloaded, _ = w.s.App.FindRecordById("items", page.Id)
	if parent.GetInt("size") != reloaded.GetInt("size") {
		t.Errorf("folder size %d != page size %d", parent.GetInt("size"), reloaded.GetInt("size"))
	}
}

func TestPatchAccessAndTypes(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Doc.dpage", types.TypePage)
	board := testutil.CreateItem(t, w.s.App, w.ws, "", "Board.dboard", types.TypeWhiteboard)
	folder := testutil.CreateItem(t, w.s.App, w.ws, "", "Folder", types.TypeFolder)

	cases := []struct {
		name, method, url, token, body string
		want                           int
	}{
		{"anonymous page patch", "PATCH", "/api/items/" + page.Id + "/patch", "", `{}`, http.StatusUnauthorized},
		{"non-member page patch", "PATCH", "/api/items/" + page.Id + "/patch", w.outsider, `{}`, http.StatusForbidden},
		{"non-member blocks", "GET", "/api/items/" + page.Id + "/blocks?ids=a", w.outsider, ``, http.StatusForbidden},
		{"non-member elements", "PATCH", "/api/items/" + board.Id + "/elements", w.outsider, `{}`, http.StatusForbidden},
		{"patch a whiteboard", "PATCH", "/api/items/" + board.Id + "/patch", w.member, `{}`, http.StatusBadRequest},
		{"patch a folder", "PATCH", "/api/items/" + folder.Id + "/patch", w.member, `{}`, http.StatusBadRequest},
		{"elements of a page", "PATCH", "/api/items/" + page.Id + "/elements", w.member, `{}`, http.StatusBadRequest},
		{"blocks of a whiteboard", "GET", "/api/items/" + board.Id + "/blocks?ids=a", w.member, ``, http.StatusBadRequest},
		{"unknown item", "PATCH", "/api/items/nope/patch", w.member, `{}`, http.StatusNotFound},
		{"blocks without ids", "GET", "/api/items/" + page.Id + "/blocks", w.member, ``, http.StatusBadRequest},
		{"invalid element", "PATCH", "/api/items/" + board.Id + "/elements", w.member, `{"elements":{"a":"nope"}}`, http.StatusBadRequest},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if code, resp := w.call(c.method, c.url, c.token, c.body); code != c.want {
				t.Fatalf("status = %d, want %d (%v)", code, c.want, resp)
			}
		})
	}
}

func TestPatchOfATrashedItemIsRejected(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Doc.dpage", types.TypePage)
	if _, err := items.SoftDelete(w.s.App, page.Id); err != nil {
		t.Fatal(err)
	}
	if code, _ := w.call("PATCH", "/api/items/"+page.Id+"/patch", w.member, `{"blocks":{"a":`+blockA+`}}`); code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", code)
	}
}

func TestBlocksEndpointReturnsOnlyTheRequestedBlocks(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Doc.dpage", types.TypePage)
	w.call("PATCH", "/api/items/"+page.Id+"/patch", w.member, `{"blocks":{"a":`+blockA+`,"b":{"type":"Paragraph","value":[]},"c":{"type":"Paragraph","value":[]}}}`)

	code, resp := w.call("GET", "/api/items/"+page.Id+"/blocks?ids=a,c,zzz", w.member, "")
	if code != http.StatusOK {
		t.Fatalf("blocks = %d %v", code, resp)
	}
	blocks := resp["blocks"].(map[string]any)
	if len(blocks) != 2 || blocks["a"] == nil || blocks["c"] == nil {
		t.Fatalf("blocks = %v", blocks)
	}
}

func TestElementsPatchMergesAndDerivesText(t *testing.T) {
	w := newWorld(t)
	board := testutil.CreateItem(t, w.s.App, w.ws, "", "Board.dboard", types.TypeWhiteboard)
	url := "/api/items/" + board.Id + "/elements"

	body := `{"elements":{"t":{"id":"t","type":"text","text":"Quarterly goals","version":1,"versionNonce":4,"isDeleted":false}},"appState":{"zoom":2}}`
	if code, resp := w.call("PATCH", url, w.member, body); code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}
	// A stale version of the same element is ignored; a tombstone is kept.
	body = `{"elements":{"t":{"id":"t","type":"text","text":"stale","version":0,"versionNonce":1,"isDeleted":false},
		"r":{"id":"r","type":"rectangle","version":3,"versionNonce":1,"isDeleted":true}}}`
	if code, resp := w.call("PATCH", url, w.member, body); code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}

	rec, _ := w.s.App.FindRecordById("items", board.Id)
	var doc struct {
		Elements map[string]struct {
			Text      string
			IsDeleted bool
		}
		AppState map[string]any
	}
	if err := json.Unmarshal([]byte(rec.GetString("doc")), &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Elements["t"].Text != "Quarterly goals" || !doc.Elements["r"].IsDeleted || doc.AppState["zoom"] != float64(2) {
		t.Fatalf("doc = %s", rec.GetString("doc"))
	}
	if !strings.Contains(rec.GetString("docText"), "Quarterly goals") {
		t.Errorf("docText = %q", rec.GetString("docText"))
	}
	if rec.GetInt("size") != len(rec.GetString("doc")) {
		t.Errorf("size = %d", rec.GetInt("size"))
	}
}

// A patch that names a base version older than the item is refused with 409 and the current version, so the sender merges
// before it sends; a patch on the current version, or without a base, is applied.
func TestPatchWithAStaleBaseVersionIsRefusedWithTheCurrentVersion(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Doc.dpage", types.TypePage)
	board := testutil.CreateItem(t, w.s.App, w.ws, "", "Board.dboard", types.TypeWhiteboard)
	base := testutil.CreateItem(t, w.s.App, w.ws, "", "Data.dbase", types.TypeBase)

	version := func(id string) int64 {
		rec, err := w.s.App.FindRecordById("items", id)
		if err != nil {
			t.Fatal(err)
		}
		return rec.GetDateTime("updated").Time().UnixMilli()
	}
	cases := []struct {
		name, url, body string
		id              string
	}{
		{"page", "/api/items/" + page.Id + "/patch", `{"blocks":{"a":` + blockA + `},"base":%d}`, page.Id},
		{"board", "/api/items/" + board.Id + "/elements", `{"elements":{"t":{"id":"t","type":"text","version":1,"versionNonce":4,"isDeleted":false}},"base":%d}`, board.Id},
		{"base", "/api/items/" + base.Id + "/basedoc", `{"top":{"description":"x"},"base":%d}`, base.Id},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			before := w.doc(c.id)
			current := version(c.id)
			code, resp := w.call("PATCH", c.url, w.member, fmt.Sprintf(c.body, current-1000))
			if code != http.StatusConflict {
				t.Fatalf("stale base = %d %v, want 409", code, resp)
			}
			data, _ := resp["data"].(map[string]any)
			if resp["message"] != patch.StaleBaseMessage || data["version"] != float64(current) || data["updated"] == "" {
				t.Fatalf("response = %v", resp)
			}
			if len(w.doc(c.id)) != len(before) {
				t.Errorf("a refused patch changed the document: %v", w.doc(c.id))
			}

			if code, resp = w.call("PATCH", c.url, w.member, fmt.Sprintf(c.body, current)); code != http.StatusOK {
				t.Fatalf("current base = %d %v", code, resp)
			}
		})
	}

	// No base (0 or absent) is not checked.
	if code, resp := w.call("PATCH", "/api/items/"+page.Id+"/patch", w.member, `{"blocks":{"b":`+blockA+`}}`); code != http.StatusOK {
		t.Fatalf("no base = %d %v", code, resp)
	}
}

func TestPagePatchKeepsTheLinksIndexInStep(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Doc.page", types.TypePage)
	url := "/api/items/" + page.Id + "/patch"
	targets := func() []string {
		var out []string
		if err := w.s.App.DB().NewQuery("SELECT target FROM item_links WHERE source = {:s} ORDER BY target").Bind(dbx.Params{"s": page.Id}).Column(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}

	link := `{"type":"InternalLink","value":[{"type":"internal-link","props":{"linkedId":"aaaaaaaaaaaaaaa"}}],"meta":{"order":0}}`
	embed := `{"type":"ItemEmbed","value":[{"type":"item-embed","props":{"itemId":"bbbbbbbbbbbbbbb","display":"card"}}],"meta":{"order":1}}`
	if code, resp := w.call("PATCH", url, w.member, `{"blocks":{"l":`+link+`,"e":`+embed+`}}`); code != http.StatusOK {
		t.Fatalf("patch = %d %v", code, resp)
	}
	if got := targets(); strings.Join(got, ",") != "aaaaaaaaaaaaaaa,bbbbbbbbbbbbbbb" {
		t.Fatalf("links after the patch = %v", got)
	}

	if code, resp := w.call("PATCH", url, w.member, `{"deleted":["l"]}`); code != http.StatusOK {
		t.Fatalf("delete patch = %d %v", code, resp)
	}
	if got := targets(); strings.Join(got, ",") != "bbbbbbbbbbbbbbb" {
		t.Fatalf("links after deleting a block = %v", got)
	}
}
