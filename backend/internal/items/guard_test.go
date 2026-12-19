// @file guard_test.go
// @description Tests that clients cannot write server-managed item fields on create or update, including through PocketBase's body modifiers.
package items_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func newServer(t *testing.T) *testutil.Server {
	return testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterGuard(app)
	})
}

// validValue is a well-typed value for each guarded field, so a rejection can only come from the guard.
var validValue = map[string]any{
	"path": "/abc/", "size": 1, "nativeCount": 1, "lazyCount": 1, "childCount": 1, "currentVersion": "", "deleted": "2026-10-09T10:00:00Z",
	"deletedRoot": "abc", "system": "pages", "thumbs": map[string]any{}, "thumbHash": "x", "meta": map[string]any{},
	"docText": "x", "excerpt": "x", "previewStructured": map[string]any{}, "index": "",
}

func TestEveryServerOnlyFieldHasATestValue(t *testing.T) {
	for _, f := range items.ServerOnlyFields {
		if _, ok := validValue[f]; !ok {
			t.Errorf("add a test value for %s", f)
		}
	}
	if len(validValue) != len(items.ServerOnlyFields) {
		t.Errorf("validValue has %d entries, ServerOnlyFields %d", len(validValue), len(items.ServerOnlyFields))
	}
}

func TestGuardRejectsServerOnlyFields(t *testing.T) {
	s := newServer(t)
	user := testutil.CreateUser(t, s.App, "a@example.com")
	ws := testutil.CreateWorkspace(t, s.App, user, "Team")
	existing := testutil.CreateItem(t, s.App, ws, "", "existing.txt", "file")
	token := testutil.Token(t, user)

	create := func(fields map[string]any) *httpResult {
		base := map[string]any{"workspace": ws.Id, "type": "file", "name": "new-" + strings.Repeat("x", len(fields))}
		for k, v := range fields {
			base[k] = v
		}
		return send(s, http.MethodPost, "/api/collections/items/records", token, base)
	}
	update := func(fields map[string]any) *httpResult {
		return send(s, http.MethodPatch, "/api/collections/items/records/"+existing.Id, token, fields)
	}

	for _, field := range items.ServerOnlyFields {
		t.Run(field, func(t *testing.T) {
			for op, do := range map[string]func(map[string]any) *httpResult{"create": create, "update": update} {
				res := do(map[string]any{field: validValue[field]})
				if res.code != http.StatusBadRequest || !strings.Contains(res.body, "managed by the server") || !strings.Contains(res.body, field) {
					t.Errorf("%s with %s: status %d, body %s", op, field, res.code, res.body)
				}
			}
		})
	}

	t.Run("body modifiers cannot bypass the guard", func(t *testing.T) {
		for _, key := range []string{"size+", "size-", "nativeCount+", "+path", "lazyCount-"} {
			if res := update(map[string]any{key: 1}); res.code != http.StatusBadRequest {
				t.Errorf("update with %q: status %d (%s)", key, res.code, res.body)
			}
		}
	})

	t.Run("a rejected request changes nothing", func(t *testing.T) {
		update(map[string]any{"name": "renamed.txt", "size": 99})
		fresh, err := s.App.FindRecordById("items", existing.Id)
		if err != nil {
			t.Fatal(err)
		}
		if fresh.GetString("name") != "existing.txt" || fresh.GetInt("size") != 0 {
			t.Fatalf("record changed: name=%q size=%d", fresh.GetString("name"), fresh.GetInt("size"))
		}
	})

	t.Run("ordinary fields are still writable", func(t *testing.T) {
		if res := create(map[string]any{"order": 3, "icon": "star"}); res.code != http.StatusOK {
			t.Fatalf("create: status %d (%s)", res.code, res.body)
		}
		if res := update(map[string]any{"name": "renamed.txt", "color": "red", "tags": []string{"a"}}); res.code != http.StatusOK {
			t.Fatalf("update: status %d (%s)", res.code, res.body)
		}
	})

	t.Run("superusers are exempt", func(t *testing.T) {
		su := newSuperuser(t, s.App)
		res := send(s, http.MethodPatch, "/api/collections/items/records/"+existing.Id, testutil.Token(t, su), map[string]any{"size": 7})
		if res.code != http.StatusOK {
			t.Fatalf("status %d (%s)", res.code, res.body)
		}
	})
}

type httpResult struct {
	code int
	body string
}

func send(s *testutil.Server, method, url, token string, fields map[string]any) *httpResult {
	b, _ := json.Marshal(fields)
	rec := s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: string(b)})
	return &httpResult{code: rec.Code, body: rec.Body.String()}
}

func newSuperuser(t *testing.T, app core.App) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	su := core.NewRecord(col)
	su.SetEmail("root@example.com")
	su.SetPassword("password1234")
	if err := app.Save(su); err != nil {
		t.Fatal(err)
	}
	return su
}
