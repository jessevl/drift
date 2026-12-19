// @file search_test.go
// @description Tests the search endpoint: name substrings and prefix ranking, content snippets, tasks, scope, deleted items, hostile queries.
package search_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/search"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/workspaces"
)

type world struct {
	t     *testing.T
	s     *testutil.Server
	token string
	other string
	ws    *core.Record
}

func newWorld(t *testing.T) *world {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			search.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	return &world{t: t, s: s, token: testutil.Token(t, user), other: testutil.Token(t, outsider),
		ws: testutil.CreateWorkspace(t, s.App, user, "Team")}
}

func (w *world) item(parent, name, itemType string) *core.Record {
	return testutil.CreateItem(w.t, w.s.App, w.ws, parent, name, itemType)
}

func (w *world) page(parent, name, text string) *core.Record {
	rec := w.item(parent, name, types.TypePage)
	doc, _ := json.Marshal(map[string]any{"b": map[string]any{
		"type":  "Paragraph",
		"value": []any{map[string]any{"children": []any{map[string]any{"text": text}}}},
		"meta":  map[string]any{"order": 0},
	}})
	rec.Set("doc", string(doc))
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatal(err)
	}
	return rec
}

func (w *world) task(list *core.Record, title, description string) {
	col, _ := w.s.App.FindCollectionByNameOrId("tasks")
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("list", list.Id)
	rec.Set("title", title)
	rec.Set("description", description)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatal(err)
	}
}

type response struct {
	Query string `json:"query"`
	Items []struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		Match   string `json:"match"`
		Snippet string `json:"snippet"`
	} `json:"items"`
	Tasks []struct {
		ID           string `json:"id"`
		Title        string `json:"title"`
		TitleSnippet string `json:"titleSnippet"`
		ListName     string `json:"listName"`
	} `json:"tasks"`
}

func (w *world) search(token string, params url.Values) (int, response) {
	w.t.Helper()
	if params.Get("workspace") == "" {
		params.Set("workspace", w.ws.Id)
	}
	rec := w.s.Get("/api/search?"+params.Encode(), token)
	var out response
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (w *world) names(q string, extra ...string) []string {
	w.t.Helper()
	params := url.Values{"q": {q}}
	for i := 0; i+1 < len(extra); i += 2 {
		params.Set(extra[i], extra[i+1])
	}
	code, res := w.search(w.token, params)
	if code != http.StatusOK {
		w.t.Fatalf("search %q = %d", q, code)
	}
	var out []string
	for _, it := range res.Items {
		out = append(out, it.Name)
	}
	return out
}

func eq(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func TestNameSearchFindsSubstringsAndRanksPrefixesFirst(t *testing.T) {
	w := newWorld(t)
	w.item("", "Invoice-2026.bin", types.TypeFile)
	w.item("", "Voice memo.bin", types.TypeFile)
	w.item("", "Unrelated.bin", types.TypeFile)
	w.item("", "Revoice notes.dpage", types.TypePage)

	got := w.names("voice")
	// The prefix match comes first; the substring matches follow.
	if len(got) != 3 || got[0] != "Voice memo.bin" {
		t.Fatalf("results = %v", got)
	}
	for _, name := range got[1:] {
		if name != "Invoice-2026.bin" && name != "Revoice notes.dpage" {
			t.Fatalf("unexpected result %q in %v", name, got)
		}
	}
	if got := w.names("VOICE"); len(got) != 3 {
		t.Errorf("search is case sensitive: %v", got)
	}
}

func TestShortQueriesMatchNamePrefixes(t *testing.T) {
	w := newWorld(t)
	w.item("", "Budget.dpage", types.TypePage)
	w.item("", "Bank.bin", types.TypeFile)
	w.item("", "Abba.xyz", types.TypeFile)

	got := w.names("b")
	if len(got) != 3 { // Budget, Bank and the Bases system folder
		t.Fatalf("results for b = %v", got)
	}
	for _, name := range got {
		if !strings.HasPrefix(name, "B") {
			t.Errorf("%q does not start with b", name)
		}
	}
	if got := w.names("ba"); len(got) != 2 || !(eq(got, []string{"Bases", "Bank.bin"}) || eq(got, []string{"Bank.bin", "Bases"})) {
		t.Errorf("results for ba = %v", got)
	}
	if got := w.names("%"); len(got) != 0 {
		t.Errorf("a wildcard matched %v", got)
	}
}

func TestContentSearchReturnsHighlightedSnippets(t *testing.T) {
	w := newWorld(t)
	w.page("", "Plan.dpage", "We will ship the quarterly roadmap before <script>alert(1)</script> the summer")
	w.page("", "Other.dpage", "nothing relevant here")

	code, res := w.search(w.token, url.Values{"q": {"roadmap"}})
	if code != http.StatusOK || len(res.Items) != 1 {
		t.Fatalf("code %d, results %+v", code, res.Items)
	}
	it := res.Items[0]
	if it.Match != "content" || !strings.Contains(it.Snippet, "<mark>roadmap</mark>") {
		t.Errorf("hit = %+v", it)
	}
	if strings.Contains(it.Snippet, "<script>") {
		t.Errorf("the snippet carries unescaped markup: %s", it.Snippet)
	}
}

func TestNameHitsComeBeforeContentHitsWithoutDuplicates(t *testing.T) {
	w := newWorld(t)
	w.page("", "Roadmap.dpage", "the roadmap lives here")
	w.page("", "Notes.dpage", "see the roadmap")

	code, res := w.search(w.token, url.Values{"q": {"roadmap"}})
	if code != http.StatusOK || len(res.Items) != 2 {
		t.Fatalf("code %d, results %+v", code, res.Items)
	}
	if res.Items[0].Name != "Roadmap.dpage" || res.Items[0].Match != "name" || res.Items[1].Match != "content" {
		t.Errorf("order = %+v", res.Items)
	}
	// The name match also carries a snippet of its text for the preview; the item was still found by name.
	if !strings.Contains(res.Items[0].Snippet, "<mark>roadmap</mark>") {
		t.Errorf("a name match whose text holds the word has no snippet: %+v", res.Items[0])
	}
	if _, names := w.search(w.token, url.Values{"q": {"roadmap"}, "include": {"names"}}); len(names.Items) == 0 || names.Items[0].Snippet != "" {
		t.Errorf("names-only search must not read text: %+v", names.Items)
	}
}

func TestTaskSearch(t *testing.T) {
	w := newWorld(t)
	list := w.item("", "Groceries.dtasks", types.TypeTasks)
	w.task(list, "Buy oat milk", "the barista kind")
	w.task(list, "Call dentist", "")

	code, res := w.search(w.token, url.Values{"q": {"milk"}})
	if code != http.StatusOK || len(res.Tasks) != 1 {
		t.Fatalf("code %d, tasks %+v", code, res.Tasks)
	}
	if got := res.Tasks[0]; got.Title != "Buy oat milk" || got.ListName != "Groceries.dtasks" || !strings.Contains(got.TitleSnippet, "<mark>milk</mark>") {
		t.Errorf("task = %+v", got)
	}

	// Tasks of a trashed list are not found.
	if _, err := items.SoftDelete(w.s.App, list.Id); err != nil {
		t.Fatal(err)
	}
	if _, res = w.search(w.token, url.Values{"q": {"milk"}}); len(res.Tasks) != 0 {
		t.Errorf("tasks of a trashed list: %+v", res.Tasks)
	}
}

func TestScopeLimitsResultsToTheFolderSubtree(t *testing.T) {
	w := newWorld(t)
	a := w.item("", "A", types.TypeFolder)
	inner := w.item(a.Id, "Inner", types.TypeFolder)
	b := w.item("", "B", types.TypeFolder)
	w.item(a.Id, "report-a.bin", types.TypeFile)
	w.item(inner.Id, "report-inner.bin", types.TypeFile)
	w.item(b.Id, "report-b.bin", types.TypeFile)

	if got := w.names("report", "scope", a.Id); len(got) != 2 {
		t.Errorf("scope A = %v", got)
	}
	if got := w.names("report", "scope", inner.Id); !eq(got, []string{"report-inner.bin"}) {
		t.Errorf("scope inner = %v", got)
	}
	if got := w.names("report"); len(got) != 3 {
		t.Errorf("no scope = %v", got)
	}
	file := w.item("", "x.bin", types.TypeFile)
	if code, _ := w.search(w.token, url.Values{"q": {"report"}, "scope": {file.Id}}); code != http.StatusBadRequest {
		t.Errorf("a file as scope gave %d", code)
	}
	if code, _ := w.search(w.token, url.Values{"q": {"report"}, "scope": {"nope"}}); code != http.StatusNotFound {
		t.Errorf("an unknown scope gave %d", code)
	}
}

func TestTypesFilter(t *testing.T) {
	w := newWorld(t)
	w.item("", "plan.dpage", types.TypePage)
	w.item("", "plan.bin", types.TypeFile)
	w.item("", "plan", types.TypeFolder)

	if got := w.names("plan", "types", "page"); !eq(got, []string{"plan.dpage"}) {
		t.Errorf("page only = %v", got)
	}
	if got := w.names("plan", "types", "page,folder"); len(got) != 2 {
		t.Errorf("page,folder = %v", got)
	}
	if code, _ := w.search(w.token, url.Values{"q": {"plan"}, "types": {"nonsense"}}); code != http.StatusBadRequest {
		t.Errorf("unknown type gave %d", code)
	}
}

func TestDeletedAndHiddenItemsAreExcluded(t *testing.T) {
	w := newWorld(t)
	gone := w.page("", "gone-report.dpage", "secret roadmap")
	w.page("", "kept-report.dpage", "secret roadmap")
	junk := w.item("", "report-junk.bin", types.TypeFile)
	if _, err := items.SoftDelete(w.s.App, gone.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET hidden = 1 WHERE id = {:id}").Bind(map[string]any{"id": junk.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if got := w.names("report"); !eq(got, []string{"kept-report.dpage"}) {
		t.Errorf("name results = %v", got)
	}
	if got := w.names("roadmap"); !eq(got, []string{"kept-report.dpage"}) {
		t.Errorf("content results = %v", got)
	}

	// Restoring brings the item back.
	if _, err := items.Restore(w.s.App, gone.Id); err != nil {
		t.Fatal(err)
	}
	if got := w.names("report"); len(got) != 2 {
		t.Errorf("after restore = %v", got)
	}
}

func TestHostileQueriesDoNotBreakSearch(t *testing.T) {
	w := newWorld(t)
	w.page("", "Report.dpage", "plain text")
	for _, q := range []string{`"`, `""`, `a" OR "b`, `NEAR(a b)`, `name:report`, `*`, `-`, `report*`, `(`, `{}`, `^report`, `a.b-c`, strings.Repeat("x", 5000), `' OR 1=1 --`} {
		if code, _ := w.search(w.token, url.Values{"q": {q}}); code != http.StatusOK {
			t.Errorf("query %q gave %d", q, code)
		}
	}
}

func TestSearchRequiresAuthMembershipAndParameters(t *testing.T) {
	w := newWorld(t)
	if code, _ := w.search("", url.Values{"q": {"x"}}); code != http.StatusUnauthorized {
		t.Errorf("anonymous = %d", code)
	}
	if code, _ := w.search(w.other, url.Values{"q": {"x"}}); code != http.StatusForbidden {
		t.Errorf("non-member = %d", code)
	}
	if code, _ := w.search(w.token, url.Values{"q": {""}}); code != http.StatusBadRequest {
		t.Errorf("empty query = %d", code)
	}
	if rec := w.s.Get("/api/search?q=x", w.token); rec.Code != http.StatusBadRequest {
		t.Errorf("no workspace = %d", rec.Code)
	}
}

func TestLimit(t *testing.T) {
	w := newWorld(t)
	for _, n := range []string{"a", "b", "c", "d", "e"} {
		w.item("", "file-"+n+".bin", types.TypeFile)
	}
	if got := w.names("file", "limit", "2"); len(got) != 2 {
		t.Errorf("limit 2 gave %v", got)
	}
	if got := w.names("file", "limit", "1000"); len(got) != 5 {
		t.Errorf("limit 1000 gave %v", got)
	}
}

func TestShortQueriesMatchWordsWithFirstWordsFirst(t *testing.T) {
	w := newWorld(t)
	w.item("", "Old zebra.pdf", types.TypeFile)
	w.item("", "Zebra stripes.pdf", types.TypeFile)
	w.item("", "Budget.dpage", types.TypePage)

	got := w.names("ze")
	if len(got) != 2 || got[0] != "Zebra stripes.pdf" || got[1] != "Old zebra.pdf" {
		t.Errorf("results for ze = %v, want the item that starts with it first", got)
	}
	// Short queries search names only: a page that merely contains the letters in its text is not a hit.
	w.page("", "Notes.dpage", "zeppelin and zest")
	if got := w.names("ze", "limit", "100"); len(got) != 2 {
		t.Errorf("short query matched content: %v", got)
	}
}

func TestIncludeSelectsWhatIsSearched(t *testing.T) {
	w := newWorld(t)
	w.page("", "Budget plan.dpage", "forecast numbers")
	w.page("", "Notes.dpage", "the budget is final")
	list := w.item("", "Budget list.dtasks", types.TypeTasks)
	w.task(list, "Review the budget", "")

	_, all := w.search(w.token, url.Values{"q": {"budget"}})
	if len(all.Items) != 3 || len(all.Tasks) != 1 {
		t.Fatalf("all: %d items, %d tasks", len(all.Items), len(all.Tasks))
	}
	_, names := w.search(w.token, url.Values{"q": {"budget"}, "include": {"names"}})
	if len(names.Items) != 2 || len(names.Tasks) != 0 {
		t.Errorf("names only: %d items, %d tasks", len(names.Items), len(names.Tasks))
	}
	_, content := w.search(w.token, url.Values{"q": {"budget"}, "include": {"content"}})
	if len(content.Items) == 0 || len(content.Tasks) != 0 {
		t.Errorf("content only: %d items, %d tasks", len(content.Items), len(content.Tasks))
	}
	for _, it := range content.Items {
		if it.Match != "content" {
			t.Errorf("content only returned a %s match", it.Match)
		}
	}
	_, tasks := w.search(w.token, url.Values{"q": {"budget"}, "include": {"tasks"}})
	if len(tasks.Items) != 0 || len(tasks.Tasks) != 1 {
		t.Errorf("tasks only: %d items, %d tasks", len(tasks.Items), len(tasks.Tasks))
	}
	if code, _ := w.search(w.token, url.Values{"q": {"budget"}, "include": {"everything"}}); code != http.StatusBadRequest {
		t.Errorf("unknown include gave %d", code)
	}
}

func TestSearchFiltersByKindEditorAndModifiedRange(t *testing.T) {
	w := newWorld(t)
	pdf := w.item("", "Invoice.pdf", types.TypeFile)
	w.item("", "Invoice notes.dpage", types.TypePage)
	old := w.item("", "Invoice old.txt", types.TypeFile)
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET updated = '2020-01-01 00:00:00.000Z', updatedBy = 'someoneelse0001' WHERE id = {:id}").
		Bind(map[string]any{"id": old.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET mime = 'application/pdf' WHERE id = {:id}").Bind(map[string]any{"id": pdf.Id}).Execute(); err != nil {
		t.Fatal(err)
	}

	if got := w.names("invoice", "kinds", "pdf"); !eq(got, []string{"Invoice.pdf"}) {
		t.Fatalf("kinds=pdf: %v", got)
	}
	if got := w.names("invoice", "kinds", "page"); !eq(got, []string{"Invoice notes.dpage"}) {
		t.Fatalf("kinds=page: %v", got)
	}
	if got := w.names("invoice", "by", "someoneelse0001"); !eq(got, []string{"Invoice old.txt"}) {
		t.Fatalf("by: %v", got)
	}
	if got := w.names("invoice", "modified", "week"); len(got) != 2 {
		t.Fatalf("modified=week should leave the two recent items: %v", got)
	}
	if code, _ := w.search(w.token, url.Values{"q": {"invoice"}, "modified": {"fortnight"}}); code != http.StatusBadRequest {
		t.Fatalf("a bad range = %d, want 400", code)
	}
}

// The content ranking keeps a pool of the best hits before it filters them. When the scope removes the whole pool, the
// page must still be filled from the hits ranked below it.
func TestContentSearchFillsAPageWhenTheScopeRemovesTheBestHits(t *testing.T) {
	w := newWorld(t)
	a := w.item("", "A", types.TypeFolder)
	b := w.item("", "B", types.TypeFolder)
	for i := 0; i < 20; i++ {
		w.page(b.Id, fmt.Sprintf("strong-%02d.dpage", i), "gamma gamma gamma gamma gamma")
	}
	filler := strings.Repeat("filler ", 60)
	for i := 0; i < 3; i++ {
		w.page(a.Id, fmt.Sprintf("weak-%d.dpage", i), filler+"gamma "+filler)
	}
	got := w.names("gamma", "scope", a.Id, "include", "content", "limit", "2")
	if len(got) != 2 || !strings.HasPrefix(got[0], "weak-") {
		t.Errorf("scoped content search = %v", got)
	}
}

func TestPhotoHitsCarryTheirThumbnailsAndOtherFilesDoNot(t *testing.T) {
	w := newWorld(t)
	photo := w.item("", "Harbour sunset.jpg", types.TypeFile)
	photo.Set("mime", "image/jpeg")
	photo.Set("thumbs", `{"s":"/api/blobs/abc?v=s","m":"/api/blobs/abc?v=m"}`)
	doc := w.item("", "Harbour invoice.pdf", types.TypeFile)
	doc.Set("mime", "application/pdf")
	doc.Set("thumbs", `{"s":"/api/blobs/def?v=s"}`)
	for _, rec := range []*core.Record{photo, doc} {
		if err := w.s.App.Save(rec); err != nil {
			t.Fatal(err)
		}
	}
	rec := w.s.Get("/api/search?"+url.Values{"q": {"harbour"}, "workspace": {w.ws.Id}}.Encode(), w.token)
	var out struct {
		Items []struct {
			Name   string            `json:"name"`
			Thumbs map[string]string `json:"thumbs"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Items) != 2 {
		t.Fatalf("items = %+v", out.Items)
	}
	for _, it := range out.Items {
		if has := len(it.Thumbs) > 0; has != strings.HasSuffix(it.Name, ".jpg") {
			t.Errorf("%s: thumbs = %v", it.Name, it.Thumbs)
		}
	}
}

func TestPluralQueriesFindTheSingular(t *testing.T) {
	w := newWorld(t)
	w.item("", "Invoice-2026.bin", types.TypeFile)
	w.item("", "Box 4.bin", types.TypeFile)
	w.page("", "Notes.dpage", "the test fixture is ready")
	w.item("", "Unrelated.bin", types.TypeFile)

	if got := w.names("invoices"); len(got) != 1 || got[0] != "Invoice-2026.bin" {
		t.Errorf("invoices = %v", got)
	}
	if got := w.names("boxes"); len(got) == 0 || got[0] != "Box 4.bin" {
		t.Errorf("boxes = %v", got)
	}
	code, res := w.search(w.token, url.Values{"q": {"fixtures"}})
	if code != http.StatusOK || len(res.Items) != 1 || res.Items[0].Match != "content" {
		t.Errorf("fixtures: code %d, %+v", code, res.Items)
	}
	if got := w.names("business"); len(got) != 0 {
		t.Errorf("business matched %v", got)
	}
}
