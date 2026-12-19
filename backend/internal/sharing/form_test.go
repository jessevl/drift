// @file form_test.go
// @description Security and behavior tests of public form links: who may make one, what the form page sees (its questions, never a row or a member question), that a form link opens no item endpoint and an item link opens no form, the server re-check of required, conditional and unasked answers, revocation, expiry and the trash, file uploads with their cap and receipts, and the rate limit of submissions.
package sharing_test

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
)

const publicFormDoc = `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_kind","f_why","f_qty","f_owner","f_file"],
"fields":{
 "f_name":{"id":"f_name","name":"Name","type":"text"},
 "f_kind":{"id":"f_kind","name":"Kind","type":"select","config":{"options":[{"id":"k_bug","name":"Bug"},{"id":"k_idea","name":"Idea"}]}},
 "f_why":{"id":"f_why","name":"Why","type":"text"},
 "f_qty":{"id":"f_qty","name":"Qty","type":"number"},
 "f_owner":{"id":"f_owner","name":"Owner","type":"member"},
 "f_file":{"id":"f_file","name":"Screenshot","type":"attachment"}
},"views":{
 "v_form":{"id":"v_form","name":"Report a bug","type":"form","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{"maxFileSize":64,"thanks":"Thanks!","fields":[
   {"id":"f_name","required":true},
   {"id":"f_kind"},
   {"id":"f_why","required":true,"showIf":{"field":"f_kind","op":"is","value":"k_bug"}},
   {"id":"f_owner"},
   {"id":"f_file"}
 ]}},
 "v_plain":{"id":"v_plain","name":"Plain","type":"form","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{"fields":[{"id":"f_name"}]}},
 "v_grid":{"id":"v_grid","name":"Grid","type":"grid","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{}}
},"viewOrder":["v_form","v_plain","v_grid"],"autoSeq":1}`

func (w *world) newBase(name string) *core.Record {
	w.t.Helper()
	col, err := w.s.App.FindCollectionByNameOrId("items")
	if err != nil {
		w.t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("name", name)
	rec.Set("type", types.TypeBase)
	rec.Set("doc", publicFormDoc)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatalf("create base: %v", err)
	}
	return rec
}

func (w *world) form(method, token, rest, body, contentType string) (int, string) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: method, URL: "/api/public/f/" + token + rest, Body: body, ContentType: contentType})
	return rec.Code, rec.Body.String()
}

func (w *world) submit(token, cells string) (int, string) {
	return w.form("POST", token, "/submit", `{"cells":`+cells+`}`, "application/json")
}

func (w *world) rowCount(base string) int {
	w.t.Helper()
	var n int
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM base_rows WHERE base = {:b} AND deleted = ''").Bind(dbx.Params{"b": base}).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func upload(name string, data []byte) (string, string) {
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, _ := mw.CreateFormFile("file", name)
	_, _ = part.Write(data)
	_ = mw.Close()
	return buf.String(), mw.FormDataContentType()
}

func TestFormLinkAddsRowsAndNeverReadsThem(t *testing.T) {
	w := newWorld(t, generous())
	base := w.newBase("Bugs.dbase")
	b, err := bases.LoadBase(w.s.App.DB(), base.Id)
	if err != nil {
		t.Fatal(err)
	}
	secret, _ := json.Marshal("the launch code is 1234")
	if _, err := bases.ApplyBatch(w.s.App, b, "", []bases.Op{{Op: "create", Cells: map[string]bases.CellIn{"f_name": {V: secret}}}}); err != nil {
		t.Fatal(err)
	}

	// Who may make a form link, and of what.
	for _, body := range []string{`{"formView":"v_grid"}`, `{"formView":"v_none"}`, `{"formView":"v_form","password":"pw"}`} {
		if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + base.Id + "/shares", Token: w.owner, Body: body}); rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", body, rec.Code)
		}
	}
	folder := w.item("", "Docs", types.TypeFolder)
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + folder.Id + "/shares", Token: w.owner, Body: `{"formView":"v_form"}`}); rec.Code != http.StatusBadRequest {
		t.Errorf("a form link to a folder = %d, want 400", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + base.Id + "/shares", Token: w.outside, Body: `{"formView":"v_form"}`}); rec.Code == http.StatusOK {
		t.Errorf("an outsider made a form link")
	}
	rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + base.Id + "/shares", Token: w.owner, Body: `{"formView":"v_form"}`})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"url":"/f/`) || !strings.Contains(rec.Body.String(), `"formView":"v_form"`) {
		t.Fatalf("create a form link = %d %s", rec.Code, rec.Body.String())
	}
	var made struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &made)
	token := made.Token

	// The form page sees its questions and nothing of the rows or the workspace's people.
	code, body := w.form("GET", token, "", "", "")
	if code != http.StatusOK || !strings.Contains(body, `"title":"Report a bug"`) || !strings.Contains(body, `"f_kind"`) || !strings.Contains(body, `"Thanks!"`) {
		t.Fatalf("form meta = %d %s", code, body)
	}
	if strings.Contains(body, "launch code") || strings.Contains(body, "f_owner") || strings.Contains(body, base.Id) {
		t.Errorf("form meta leaks a row, a member question or the base: %s", body)
	}

	// A form link opens no item endpoint, and an item link opens no form.
	for _, rest := range []string{"", "/items/root", "/items/root/download", "/items/root/source", "/zip"} {
		if code := w.status(token, rest); code != http.StatusNotFound {
			t.Errorf("a form link on /s%s = %d, want 404", rest, code)
		}
	}
	itemToken, _ := w.share(base.Id, `{}`)
	if code, _ := w.form("GET", itemToken, "", "", ""); code != http.StatusNotFound {
		t.Errorf("an item link on the form endpoint = %d, want 404", code)
	}
	if code, _ := w.submit(itemToken, `{"f_name":"x"}`); code != http.StatusNotFound {
		t.Errorf("an item link submits = %d, want 404", code)
	}

	// The server re-checks the answers.
	refused := []string{
		`{"f_kind":"k_idea"}`,                        // a required question is missing
		`{"f_name":"Crash","f_kind":"k_bug"}`,        // a shown conditional question is required
		`{"f_name":"x","f_qty":3}`,                   // the form does not ask it
		`{"f_name":"x","f_owner":"` + w.ws.Id + `"}`, // a member question is not asked publicly
		`{"f_name":"x","f_kind":"k_other"}`,          // not an option
		`{"f_name":"` + strings.Repeat("a", 10_001) + `"}`,
		`{"f_name":"x","f_file":[{"blob":"` + strings.Repeat("a", 64) + `","name":"x.png","size":1}]}`, // no receipt
	}
	before := w.rowCount(base.Id)
	for _, cells := range refused {
		if code, body := w.submit(token, cells); code != http.StatusBadRequest {
			t.Errorf("%.80s = %d %s, want 400", cells, code, body)
		}
	}
	code, body = w.submit(token, `{"f_name":"Idea","f_kind":"k_idea","f_why":"skipped"}`)
	if code != http.StatusOK || strings.TrimSpace(body) != `{"ok":true}` {
		t.Fatalf("a valid submission = %d %s, want {\"ok\":true} and nothing else", code, body)
	}
	if got := w.rowCount(base.Id); got != before+1 {
		t.Fatalf("rows = %d, want %d", got, before+1)
	}
	var data string
	if err := w.s.App.DB().NewQuery("SELECT data FROM base_rows WHERE base = {:b} AND data LIKE '%Idea%'").Bind(dbx.Params{"b": base.Id}).Row(&data); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(data, "skipped") {
		t.Errorf("a question hidden by its condition kept its answer: %s", data)
	}
}

func TestFormLinkEndsWithRevocationExpiryAndTrash(t *testing.T) {
	w := newWorld(t, generous())
	base := w.newBase("Bugs.dbase")
	token, id := w.share(base.Id, `{"formView":"v_form"}`)
	if code, _ := w.form("GET", token, "", "", ""); code != http.StatusOK {
		t.Fatalf("open = %d", code)
	}
	if rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/shares/" + id, Token: w.owner, Body: `{"allowDownload":true}`}); rec.Code != http.StatusBadRequest {
		t.Errorf("downloads on a form link = %d, want 400", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/shares/" + id, Token: w.owner, Body: `{"revoked":true}`}); rec.Code != http.StatusOK {
		t.Fatalf("revoke = %d", rec.Code)
	}
	if code, _ := w.form("GET", token, "", "", ""); code != http.StatusGone {
		t.Errorf("a revoked form = %d, want 410", code)
	}
	if code, _ := w.submit(token, `{"f_name":"x"}`); code != http.StatusGone {
		t.Errorf("a revoked form takes a response: %d, want 410", code)
	}

	expiring, _ := w.share(base.Id, `{"formView":"v_form","expires":"`+w.now.Add(time.Hour).UTC().Format(time.RFC3339)+`"}`)
	w.now = w.now.Add(2 * time.Hour)
	if code, _ := w.submit(expiring, `{"f_name":"x"}`); code != http.StatusGone {
		t.Errorf("an expired form takes a response: %d, want 410", code)
	}
	w.now = w.now.Add(-2 * time.Hour)

	live, _ := w.share(base.Id, `{"formView":"v_form"}`)
	if _, err := items.SoftDelete(w.s.App, base.Id); err != nil {
		t.Fatal(err)
	}
	if code, _ := w.submit(live, `{"f_name":"x"}`); code != http.StatusGone {
		t.Errorf("a form of a trashed base takes a response: %d, want 410", code)
	}
	wrong := "x" + live[1:]
	if live[0] == 'x' { // a token may start with x itself
		wrong = "y" + live[1:]
	}
	if code, _ := w.form("GET", wrong, "", "", ""); code != http.StatusNotFound {
		t.Errorf("a wrong token = %d, want 404", code)
	}
}

func TestFormUploadsNeedTheirReceipt(t *testing.T) {
	w := newWorld(t, generous())
	base := w.newBase("Bugs.dbase")
	token, _ := w.share(base.Id, `{"formView":"v_form"}`)
	other, _ := w.share(base.Id, `{"formView":"v_form"}`)
	plain, _ := w.share(base.Id, `{"formView":"v_plain"}`)

	body, ct := upload("../../shot.png", []byte("tiny bytes"))
	code, out := w.form("POST", token, "/upload", body, ct)
	if code != http.StatusOK {
		t.Fatalf("upload = %d %s", code, out)
	}
	var file bases.FormFile
	if err := json.Unmarshal([]byte(out), &file); err != nil {
		t.Fatal(err)
	}
	if file.Receipt == "" || file.Size != 10 || file.Name != "shot.png" {
		t.Fatalf("uploaded file = %+v", file)
	}
	if code, _ := w.form("POST", plain, "/upload", body, ct); code != http.StatusBadRequest {
		t.Errorf("a form without file questions takes a file: %d, want 400", code)
	}
	big, bigCT := upload("big.bin", bytes.Repeat([]byte("x"), 65))
	if code, _ := w.form("POST", token, "/upload", big, bigCT); code != http.StatusRequestEntityTooLarge {
		t.Errorf("a file over the form's cap = %d, want 413", code)
	}

	cells := func(f bases.FormFile) string {
		raw, _ := json.Marshal(map[string]any{"f_name": "With file", "f_file": []bases.FormFile{f}})
		return string(raw)
	}
	tampered := file
	tampered.Size = 1
	if code, _ := w.submit(token, cells(tampered)); code != http.StatusBadRequest {
		t.Errorf("a file with a changed size = %d, want 400", code)
	}
	if code, _ := w.submit(other, cells(file)); code != http.StatusBadRequest {
		t.Errorf("a receipt of another link = %d, want 400", code)
	}
	if code, out := w.submit(token, cells(file)); code != http.StatusOK {
		t.Fatalf("a submission with its file = %d %s", code, out)
	}
	var data string
	if err := w.s.App.DB().NewQuery("SELECT data FROM base_rows WHERE base = {:b} AND data LIKE '%With file%'").Bind(dbx.Params{"b": base.Id}).Row(&data); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(data, file.Blob) || strings.Contains(data, "receipt") {
		t.Errorf("stored cell = %s, want the blob and no receipt", data)
	}
}

func TestFormSubmissionsAreRateLimited(t *testing.T) {
	limits := generous()
	limits.Submit = &counting{max: 2, seen: map[string]int{}}
	w := newWorld(t, limits)
	base := w.newBase("Bugs.dbase")
	token, _ := w.share(base.Id, `{"formView":"v_plain"}`)
	for i := 0; i < 2; i++ {
		if code, out := w.submit(token, `{"f_name":"x"}`); code != http.StatusOK {
			t.Fatalf("submission %d = %d %s", i, code, out)
		}
	}
	if code, _ := w.submit(token, `{"f_name":"x"}`); code != http.StatusTooManyRequests {
		t.Errorf("a third submission from the same address = %d, want 429", code)
	}
}
