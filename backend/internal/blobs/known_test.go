// @file known_test.go
// @description Tests POST /api/workspaces/{id}/known: own workspace only, trashed items known, purged unknown, the 1,000 limit, malformed hashes, authorization and the query plan.
package blobs_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/testutil"
)

// held makes bytes the current version of a new file item of the workspace and returns the item and the hash.
func (w *web) held(ws *core.Record, name, content string) (*core.Record, string) {
	w.t.Helper()
	b := w.ingest(ws, []byte(content), "text/plain")
	item := testutil.CreateItem(w.t, w.app, ws, "", name, "file")
	id := core.GenerateDefaultRandomId()
	if _, err := w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '')`).
		Bind(dbx.Params{"id": id, "item": item.Id, "blob": b.ID, "size": b.Size}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:i}").Bind(dbx.Params{"v": id, "i": item.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return item, b.SHA256
}

func (w *web) known(token string, ws string, hashes ...string) (int, []string) {
	w.t.Helper()
	body, _ := json.Marshal(map[string]any{"hashes": hashes})
	rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/workspaces/" + ws + "/known", Token: token, Body: string(body), ContentType: "application/json"})
	var out struct {
		Known []string `json:"known"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out.Known
}

func TestKnownAnswersOnlyFromTheWorkspace(t *testing.T) {
	w := newWeb(t)
	tok := testutil.Token(t, w.member)
	_, mine := w.held(w.ws, "mine.txt", "my bytes")
	other := testutil.CreateWorkspace(t, w.app, w.member, "Other")
	_, theirs := w.held(other, "theirs.txt", "bytes of another workspace")
	// The same bytes in both workspaces: known in each, and a hash held only elsewhere is not known here.
	_, both := w.held(other, "copy.txt", "my bytes")
	if both != mine {
		t.Fatal("same bytes should hash the same")
	}
	random := strings.Repeat("ab", 32)

	code, got := w.known(tok, w.ws.Id, mine, theirs, random)
	if code != http.StatusOK || len(got) != 1 || got[0] != mine {
		t.Fatalf("known = %d %v, want only %s", code, got, mine)
	}
	code, got = w.known(tok, other.Id, theirs, mine, random)
	if code != http.StatusOK || len(got) != 2 {
		t.Fatalf("other workspace: %d %v, want both of its own", code, got)
	}
	rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/workspaces/" + w.ws.Id + "/known", Token: tok, Body: `{"hashes":[]}`, ContentType: "application/json"})
	if !strings.Contains(rec.Body.String(), `"known":[]`) {
		t.Errorf("an empty answer is [] not null: %s", rec.Body.String())
	}
}

func TestKnownCountsTheTrashButNotPurgedItems(t *testing.T) {
	w := newWeb(t)
	tok := testutil.Token(t, w.member)
	trashed, a := w.held(w.ws, "trashed.txt", "in the trash")
	purged, b := w.held(w.ws, "purged.txt", "gone for good")
	if _, err := w.app.DB().NewQuery("UPDATE items SET deleted = '2026-01-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": trashed.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if code, got := w.known(tok, w.ws.Id, a, b); code != 200 || len(got) != 2 {
		t.Fatalf("before purge: %d %v", code, got)
	}
	if err := w.app.Delete(purged); err != nil {
		t.Fatal(err)
	}
	code, got := w.known(tok, w.ws.Id, a, b)
	if code != 200 || len(got) != 1 || got[0] != a {
		t.Errorf("after purge: %d %v, want only the trashed one", code, got)
	}
}

func TestKnownIsNotAnOldVersion(t *testing.T) {
	w := newWeb(t)
	tok := testutil.Token(t, w.member)
	item, old := w.held(w.ws, "doc.txt", "first")
	b := w.ingest(w.ws, []byte("second"), "text/plain")
	id := core.GenerateDefaultRandomId()
	_, _ = w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, 6, '')`).Bind(dbx.Params{"id": id, "item": item.Id, "blob": b.ID}).Execute()
	_, _ = w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:i}").Bind(dbx.Params{"v": id, "i": item.Id}).Execute()
	code, got := w.known(tok, w.ws.Id, old, b.SHA256)
	if code != 200 || len(got) != 1 || got[0] != b.SHA256 {
		t.Errorf("known = %d %v, want only the current version's hash", code, got)
	}
}

func TestKnownLimitsAndMalformedInput(t *testing.T) {
	w := newWeb(t)
	tok := testutil.Token(t, w.member)
	many := func(n int) []string {
		out := make([]string, n)
		for i := range out {
			out[i] = fmt.Sprintf("%064x", i)
		}
		return out
	}
	if code, _ := w.known(tok, w.ws.Id, many(blobs.MaxKnownBatch)...); code != http.StatusOK {
		t.Errorf("1,000 hashes = %d, want 200", code)
	}
	if code, _ := w.known(tok, w.ws.Id, many(blobs.MaxKnownBatch+1)...); code != http.StatusBadRequest {
		t.Errorf("1,001 hashes = %d, want 400", code)
	}
	for name, bad := range map[string]string{"short": "abc", "upper": strings.Repeat("AB", 32), "nonhex": strings.Repeat("zz", 32), "long": strings.Repeat("a", 65), "empty": ""} {
		if code, _ := w.known(tok, w.ws.Id, strings.Repeat("ab", 32), bad); code != http.StatusBadRequest {
			t.Errorf("%s hash = %d, want 400", name, code)
		}
	}
	for name, body := range map[string]string{"no hashes key": `{}`, "not json": `nope`, "wrong type": `{"hashes":"x"}`, "null": `{"hashes":null}`} {
		rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/workspaces/" + w.ws.Id + "/known", Token: tok, Body: body, ContentType: "application/json"})
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", name, rec.Code)
		}
	}
}

func TestKnownAuthorization(t *testing.T) {
	w := newWeb(t)
	_, sha := w.held(w.ws, "a.txt", "secret bytes")
	if code, _ := w.known("", w.ws.Id, sha); code != http.StatusUnauthorized {
		t.Errorf("anonymous = %d, want 401", code)
	}
	if code, got := w.known(testutil.Token(t, w.outsider), w.ws.Id, sha); code != http.StatusForbidden || len(got) != 0 {
		t.Errorf("a non-member = %d %v, want 403", code, got)
	}
	if code, _ := w.known(testutil.Token(t, w.member), "nosuchworkspace1", sha); code != http.StatusForbidden {
		t.Errorf("an unknown workspace = %d, want 403", code)
	}
}

func TestKnownQueryUsesIndexes(t *testing.T) {
	w := newWeb(t)
	q, params := blobs.KnownQueryForTest(3)
	params["ws"] = w.ws.Id
	for i := 0; i < 3; i++ {
		params[fmt.Sprintf("h%d", i)] = fmt.Sprintf("%064x", i)
	}
	plan := testutil.ExplainPlan(t, w.app, q, params)
	for _, want := range []string{"idx_blobs_workspace_sha", "idx_file_versions_blob"} {
		if !strings.Contains(plan, want) {
			t.Errorf("plan lacks %s:\n%s", want, plan)
		}
	}
	if strings.Contains(plan, "SCAN items") || strings.Contains(plan, "SCAN b") || strings.Contains(plan, "SCAN v") {
		t.Errorf("plan scans a table:\n%s", plan)
	}
}
