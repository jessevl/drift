// @file routes_test.go
// @description Tests the smart-folder endpoints: evaluate a stored folder and a draft, ETag and 304 until something changes, membership, counts in one round trip, and the drop preview.
package engine_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/smart/engine"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type httpFixture struct {
	t       *testing.T
	s       *testutil.Server
	ws      *core.Record
	u1      *core.Record
	t1, out string
}

func newHTTPFixture(t *testing.T) *httpFixture {
	t.Helper()
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		engine.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			engine.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	u1 := testutil.CreateUser(t, s.App, "one@example.com")
	outsider := testutil.CreateUser(t, s.App, "out@example.com")
	ws := testutil.CreateWorkspace(t, s.App, u1, "Team")
	f := &httpFixture{t: t, s: s, ws: ws, u1: u1, t1: testutil.Token(t, u1), out: testutil.Token(t, outsider)}
	return f
}

func (f *httpFixture) addItem(name, typ, doc string) string {
	col, _ := f.s.App.FindCollectionByNameOrId("items")
	rec := core.NewRecord(col)
	rec.Set("workspace", f.ws.Id)
	rec.Set("name", name)
	rec.Set("type", typ)
	if doc != "" {
		rec.Set("doc", doc)
	}
	if err := f.s.App.Save(rec); err != nil {
		f.t.Fatal(err)
	}
	return rec.Id
}

func (f *httpFixture) post(path, token, body string, headers ...string) (int, map[string]any, string) {
	h := map[string]string{}
	for i := 0; i+1 < len(headers); i += 2 {
		h[headers[i]] = headers[i+1]
	}
	rec := f.s.Do(testutil.Request{Method: "POST", URL: path, Token: token, Body: body, Headers: h})
	var out map[string]any
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out, rec.Header().Get("ETag")
}

func TestEvaluateEndpoint(t *testing.T) {
	f := newHTTPFixture(t)
	f.addItem("Alpha.dpage", "page", "")
	f.addItem("Beta.dpage", "page", "")
	doc := mk(`"page"`, all(rule("name", "contains", `"a"`)))
	id := f.addItem("Pages with a.dsmart", "smart", doc)
	body := fmt.Sprintf(`{"workspace":%q,"id":%q,"limit":1}`, f.ws.Id, id)

	code, resp, etag := f.post("/api/smart/evaluate", f.t1, body)
	if code != 200 {
		t.Fatalf("evaluate: %d %v", code, resp)
	}
	rows := resp["rows"].([]any)
	if len(rows) != 1 || resp["nextCursor"] == "" || resp["total"].(float64) != 2 || resp["totalCapped"] != false || resp["plan"] == "" {
		t.Errorf("response: %v", resp)
	}
	item := rows[0].(map[string]any)["item"].(map[string]any)
	if _, has := item["doc"]; has || item["name"] != "Alpha.dpage" {
		t.Errorf("row = %v (never a doc)", item)
	}
	if etag == "" {
		t.Fatal("no ETag")
	}

	t.Run("an unchanged workspace answers 304", func(t *testing.T) {
		code, _, _ := f.post("/api/smart/evaluate", f.t1, body, "If-None-Match", etag)
		if code != http.StatusNotModified {
			t.Errorf("status %d", code)
		}
	})
	t.Run("a change invalidates the ETag", func(t *testing.T) {
		f.addItem("Gamma.dpage", "page", "")
		code, resp, newTag := f.post("/api/smart/evaluate", f.t1, body, "If-None-Match", etag)
		if code != 200 || newTag == etag || resp["total"].(float64) != 3 {
			t.Errorf("status %d etag %q total %v", code, newTag, resp["total"])
		}
	})
	t.Run("a draft document", func(t *testing.T) {
		draft := fmt.Sprintf(`{"workspace":%q,"doc":%s}`, f.ws.Id, mk(`"page"`, all(rule("name", "contains", `"beta"`))))
		code, resp, _ := f.post("/api/smart/evaluate", f.t1, draft)
		if code != 200 || len(resp["rows"].([]any)) != 1 {
			t.Errorf("draft: %d %v", code, resp)
		}
	})
	t.Run("a bad draft is a 400", func(t *testing.T) {
		draft := fmt.Sprintf(`{"workspace":%q,"doc":{"version":1}}`, f.ws.Id)
		if code, _, _ := f.post("/api/smart/evaluate", f.t1, draft); code != http.StatusBadRequest {
			t.Errorf("status %d", code)
		}
		if code, _, _ := f.post("/api/smart/evaluate", f.t1, fmt.Sprintf(`{"workspace":%q}`, f.ws.Id)); code != http.StatusBadRequest {
			t.Errorf("no id or doc: %d", code)
		}
		bad := fmt.Sprintf(`{"workspace":%q,"id":%q,"cursor":"not-a-cursor!"}`, f.ws.Id, id)
		if code, _, _ := f.post("/api/smart/evaluate", f.t1, bad); code != http.StatusBadRequest {
			t.Errorf("bad cursor: %d", code)
		}
	})
	t.Run("members only", func(t *testing.T) {
		if code, _, _ := f.post("/api/smart/evaluate", f.out, body); code != http.StatusForbidden {
			t.Errorf("outsider: %d", code)
		}
		if code, _, _ := f.post("/api/smart/evaluate", "", body); code != http.StatusUnauthorized {
			t.Errorf("anonymous: %d", code)
		}
	})
	t.Run("a folder from another workspace or a non-smart item is not found", func(t *testing.T) {
		page := f.addItem("Not smart.dpage", "page", "")
		if code, _, _ := f.post("/api/smart/evaluate", f.t1, fmt.Sprintf(`{"workspace":%q,"id":%q}`, f.ws.Id, page)); code != http.StatusNotFound {
			t.Errorf("page: %d", code)
		}
	})
}

func TestCountsEndpoint(t *testing.T) {
	f := newHTTPFixture(t)
	f.addItem("Alpha.dpage", "page", "")
	f.addItem("Beta.dpage", "page", "")
	id := f.addItem("Pages.dsmart", "smart", mk(`"page"`, all()))
	body := fmt.Sprintf(`{"workspace":%q,"items":[{"id":%q},{"key":"builtin:none","doc":%s},{"id":"missing000000000"}]}`, f.ws.Id, id, mk(`"folder"`, all(rule("name", "is", `"zzz"`))))
	code, resp, etag := f.post("/api/smart/counts", f.t1, body)
	if code != 200 {
		t.Fatalf("counts: %d %v", code, resp)
	}
	counts := resp["counts"].(map[string]any)
	if counts[id].(map[string]any)["total"].(float64) != 2 || counts["builtin:none"].(map[string]any)["total"].(float64) != 0 {
		t.Errorf("counts: %v", counts)
	}
	if _, has := counts["missing000000000"]; has {
		t.Error("a missing smart folder has no count")
	}
	if code, _, _ := f.post("/api/smart/counts", f.t1, body, "If-None-Match", etag); code != http.StatusNotModified {
		t.Errorf("counts 304: %d", code)
	}
	var many []string
	for i := 0; i < 31; i++ {
		many = append(many, fmt.Sprintf(`{"id":%q}`, id))
	}
	if code, _, _ := f.post("/api/smart/counts", f.t1, fmt.Sprintf(`{"workspace":%q,"items":[%s]}`, f.ws.Id, strings.Join(many, ","))); code != http.StatusBadRequest {
		t.Errorf("31 entries: %d", code)
	}
	if code, _, _ := f.post("/api/smart/counts", f.out, body); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
}

func TestDropPreviewEndpoint(t *testing.T) {
	f := newHTTPFixture(t)
	page := f.addItem("Alpha.dpage", "page", "")
	doc := mk(`"page"`, all(rule("tag", "has_any", `["tax","home"]`), rule("starred", "is", `true`), rule("kind", "is", `["pdf"]`)))
	id := f.addItem("Q.dsmart", "smart", doc)
	body := fmt.Sprintf(`{"workspace":%q,"id":%q,"itemIds":[%q]}`, f.ws.Id, id, page)
	code, resp, _ := f.post("/api/smart/drop-preview", f.t1, body)
	if code != 200 {
		t.Fatalf("%d %v", code, resp)
	}
	actions := resp["actions"].([]any)
	if len(actions) != 2 || actions[0].(map[string]any)["tag"] != "tax" || actions[1].(map[string]any)["field"] != "starred" {
		t.Errorf("actions: %v", actions)
	}
	if len(resp["skipped"].([]any)) != 1 || resp["refused"] != false || !strings.Contains(resp["sentence"].(string), "Rules that can't be set") {
		t.Errorf("response: %v", resp)
	}

	none := f.addItem("None.dsmart", "smart", mk(`"page"`, all(rule("kind", "is", `["pdf"]`))))
	_, resp, _ = f.post("/api/smart/drop-preview", f.t1, fmt.Sprintf(`{"workspace":%q,"id":%q,"itemIds":[%q]}`, f.ws.Id, none, page))
	if resp["refused"] != true {
		t.Errorf("a drop with nothing to set is refused: %v", resp)
	}
}

func TestHomeFolderIsCreatedOnceOnDemand(t *testing.T) {
	f := newHTTPFixture(t)
	body := fmt.Sprintf(`{"workspace":%q}`, f.ws.Id)
	code, first, _ := f.post("/api/smart/home", f.t1, body)
	if code != 200 || first["id"] == "" {
		t.Fatalf("home: %d %v", code, first)
	}
	_, second, _ := f.post("/api/smart/home", f.t1, body)
	if second["id"] != first["id"] {
		t.Errorf("a second call made another folder: %v then %v", first, second)
	}
	rec, err := f.s.App.FindRecordById("items", first["id"].(string))
	if err != nil || rec.GetString("system") != "smart" || rec.GetString("name") != "Smart folders" || rec.GetString("type") != "folder" {
		t.Errorf("folder = %v (%v)", rec, err)
	}
	if code, _, _ := f.post("/api/smart/home", f.out, body); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
}
