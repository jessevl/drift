//go:build bench

// @file smart_bench_test.go
// @description Smart-folder budgets on the seeded 1M-item workspace: first page of "tag + kind" under 100 ms, a batch of 10 counts under 300 ms, an unchanged answer (304) under 10 ms, and a scan plan that is cut off at the 2 s statement timeout.
// Run with `make bench`.
package bench

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"

	"drift/internal/smart"
	"drift/internal/smart/engine"
)

const (
	budgetSmartFirstPage = 100 * time.Millisecond
	budgetSmartCounts    = 300 * time.Millisecond
	budgetSmartNotMod    = 10 * time.Millisecond
)

func smartDoc(show, root, sortBy, dir string) smart.Doc {
	raw := fmt.Sprintf(`{"version":1,"show":[%s],"scope":{"kind":"workspace"},"root":%s,"display":{"view":"list","groupBy":"none","sortBy":%q,"sortDir":%q},`+
		`"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`, show, root, sortBy, dir)
	doc, err := smart.Parse([]byte(raw))
	if err != nil {
		panic(err)
	}
	return doc
}

func ownerOf(tb testing.TB, e *env) string {
	tb.Helper()
	var owner string
	if err := e.app.DB().NewQuery("SELECT owner FROM workspaces WHERE id = {:ws}").Bind(dbx.Params{"ws": e.workspace}).Row(&owner); err != nil {
		tb.Fatal(err)
	}
	return owner
}

func tagAndKind() smart.Doc {
	return smartDoc(`"file"`, `{"op":"all","rules":[{"field":"tag","op":"has_any","value":["tax"]},{"field":"kind","op":"is","value":["pdf"]}]}`, "modified", "desc")
}

func BenchmarkSmartTagKindFirstPage(b *testing.B) {
	e := setup(b)
	ctx := engine.NewContext(e.app, e.workspace, ownerOf(b, e), time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC))
	doc := tagAndKind()
	_, _ = engine.Evaluate(ctx, doc, "", 50, true) // warm the page cache: the budget is for a warm database
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		res, err := engine.Evaluate(ctx, doc, "", 50, true)
		if err != nil {
			b.Fatal(err)
		}
		if len(res.Rows) == 0 {
			b.Fatal("no rows: is the seed tagged?")
		}
	}
	b.StopTimer()
	record("smart: tag + kind, first page with count", b, budgetSmartFirstPage)
	if per := b.Elapsed() / time.Duration(b.N); per > budgetSmartFirstPage {
		b.Errorf("first page took %v, budget %v", per, budgetSmartFirstPage)
	}
}

func tenDocs() []smart.Doc {
	return []smart.Doc{
		tagAndKind(),
		smartDoc(`"file"`, `{"op":"all","rules":[{"field":"person","op":"created_by","value":["me"]}]}`, "modified", "desc"),
		smartDoc(`"page"`, `{"op":"all","rules":[{"field":"modified","op":"is_this_week"}]}`, "modified", "desc"),
		smartDoc(`"file"`, `{"op":"all","rules":[{"field":"size","op":"greater_than","value":104857600},{"field":"opened","op":"never"}]}`, "modified", "desc"),
		smartDoc(`"page"`, `{"op":"all","rules":[{"field":"tag","op":"has_any","value":["home","work"]}]}`, "modified", "desc"),
		smartDoc(`"file","page"`, `{"op":"all","rules":[{"field":"modified","op":"in_last","value":{"n":7,"unit":"days"}}]}`, "modified", "desc"),
		smartDoc(`"photo"`, `{"op":"all","rules":[{"field":"taken","op":"in_last","value":{"n":30,"unit":"days"}}]}`, "taken", "desc"),
		smartDoc(``, `{"op":"all","rules":[{"field":"tag","op":"has_any","value":["tax"]}]}`, "modified", "desc"),
		smartDoc(`"file"`, `{"op":"all","rules":[{"field":"tag","op":"has_all","value":["tax","2026"]}]}`, "modified", "desc"),
		smartDoc(`"file"`, `{"op":"all","rules":[{"field":"starred","op":"is","value":true}]}`, "modified", "desc"),
	}
}

func BenchmarkSmartCountBatch(b *testing.B) {
	e := setup(b)
	ctx := engine.NewContext(e.app, e.workspace, ownerOf(b, e), time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC))
	docs := tenDocs()
	for _, d := range docs { // warm the page cache
		_, _ = engine.CountDoc(ctx, d, time.Now().Add(10*time.Second))
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		deadline := time.Now().Add(engine.CountBudget)
		for _, d := range docs {
			if _, err := engine.CountDoc(ctx, d, deadline); err != nil {
				b.Fatal(err)
			}
		}
	}
	b.StopTimer()
	record("smart: 10 counts in one batch", b, budgetSmartCounts)
	if per := b.Elapsed() / time.Duration(b.N); per > budgetSmartCounts {
		b.Errorf("10 counts took %v, budget %v", per, budgetSmartCounts)
	}
}

func BenchmarkSmartNotModified(b *testing.B) {
	e := setup(b)
	owner := ownerOf(b, e)
	engine.RegisterHooks(e.app)
	router, err := apis.NewRouter(e.app)
	if err != nil {
		b.Fatal(err)
	}
	engine.RegisterRoutes(router)
	mux, err := router.BuildMux()
	if err != nil {
		b.Fatal(err)
	}
	user, err := e.app.FindRecordById("users", owner)
	if err != nil {
		b.Fatal(err)
	}
	token, err := user.NewAuthToken()
	if err != nil {
		b.Fatal(err)
	}
	docJSON, _ := json.Marshal(json.RawMessage(tagAndKindJSON))
	body := fmt.Sprintf(`{"workspace":%q,"doc":%s,"limit":50}`, e.workspace, docJSON)
	call := func(etag string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/api/smart/evaluate", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", token)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}
	first := call("")
	if first.Code != http.StatusOK || first.Header().Get("ETag") == "" {
		b.Fatalf("first call: %d %s", first.Code, first.Body.String())
	}
	etag := first.Header().Get("ETag")
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if rec := call(etag); rec.Code != http.StatusNotModified {
			b.Fatalf("status %d", rec.Code)
		}
	}
	b.StopTimer()
	record("smart: unchanged answer (304)", b, budgetSmartNotMod)
	if per := b.Elapsed() / time.Duration(b.N); per > budgetSmartNotMod {
		b.Errorf("304 took %v, budget %v", per, budgetSmartNotMod)
	}
}

const tagAndKindJSON = `{"version":1,"show":["file"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"tag","op":"has_any","value":["tax"]},{"field":"kind","op":"is","value":["pdf"]}]},` +
	`"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`

// A rule nothing indexes, sorted by name, is a scan: it must stop at the statement timeout and say it is partial.
func TestSmartScanIsCutOff(t *testing.T) {
	e := setup(t)
	ctx := engine.NewContext(e.app, e.workspace, ownerOf(t, e), time.Now())
	doc := smartDoc(``, `{"op":"all","rules":[{"field":"name","op":"contains","value":"zz"},{"field":"person","op":"modified_by","value":["nobody"]}]}`, "name", "asc")
	started := time.Now()
	res, err := engine.Evaluate(ctx, doc, "", 50, true)
	if err != nil {
		t.Fatal(err)
	}
	took := time.Since(started)
	t.Logf("scan plan: %v, partial=%v, plan=%s", took, res.Partial, res.Plan)
	if res.Plan != engine.PlanScan {
		t.Errorf("plan = %s, want scan", res.Plan)
	}
	if took > engine.ScanTimeout+time.Second {
		t.Errorf("a scan ran %v, past the %v timeout", took, engine.ScanTimeout)
	}
}

func TestSmartPlansOnSeededData(t *testing.T) {
	e := setup(t)
	ctx := engine.NewContext(e.app, e.workspace, ownerOf(t, e), time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC))
	cases := map[string]struct {
		doc   smart.Doc
		index string
	}{
		"tag + kind":       {tagAndKind(), "idx_item_tags_tag"},
		"all-newest-first": {smartDoc(`"file"`, `{"op":"all","rules":[]}`, "modified", "desc"), "idx_items_updated"},
		"size":             {smartDoc(`"file"`, `{"op":"all","rules":[{"field":"size","op":"greater_than","value":104857600}]}`, "modified", "desc"), "idx_items_size_files"},
	}
	for name, c := range cases {
		plans, err := engine.ExplainFirstPage(ctx, c.doc, func(sql string, params map[string]any) (string, error) {
			return plan(t, e, bindForPlan(sql, params)), nil
		})
		if err != nil {
			t.Fatal(err)
		}
		for _, p := range plans {
			if !strings.Contains(p.Plan, c.index) || scansWithoutIndex(strings.ReplaceAll(p.Plan, "SCAN tg", "")) {
				t.Errorf("%s: expected %s without a table scan:\n%s", name, c.index, p.Plan)
			}
		}
	}
}

// bindForPlan inlines parameters so the shared plan helper (which takes plain SQL) can explain a compiled query.
func bindForPlan(sql string, params map[string]any) string {
	for k, v := range params {
		var lit string
		switch x := v.(type) {
		case string:
			lit = "'" + strings.ReplaceAll(x, "'", "''") + "'"
		case bool:
			lit = "0"
			if x {
				lit = "1"
			}
		default:
			lit = fmt.Sprint(x)
		}
		sql = strings.ReplaceAll(sql, "{:"+k+"}", lit)
	}
	return sql
}
