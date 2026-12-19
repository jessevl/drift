// @file forms_test.go
// @description Tests of the internal form endpoint: required questions, conditional questions, answers to questions the form does not ask, hidden (prefilled) questions, the file size cap measured by the stored blob, and access.
package bases_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

const formDoc = `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_kind","f_why","f_qty"],
"fields":{
 "f_name":{"id":"f_name","name":"Name","type":"text"},
 "f_kind":{"id":"f_kind","name":"Kind","type":"select","config":{"options":[{"id":"k_bug","name":"Bug"},{"id":"k_idea","name":"Idea"}]}},
 "f_why":{"id":"f_why","name":"Why","type":"text"},
 "f_qty":{"id":"f_qty","name":"Qty","type":"number"}
},"views":{
 "v_form":{"id":"v_form","name":"Form","type":"form","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{"fields":[
   {"id":"f_name","required":true},
   {"id":"f_kind"},
   {"id":"f_why","required":true,"showIf":{"field":"f_kind","op":"is","value":"k_bug"}}
 ]}},
 "v_grid":{"id":"v_grid","name":"Grid","type":"grid","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{}}
},"viewOrder":["v_form","v_grid"],"autoSeq":1}`

func TestFormSubmit(t *testing.T) {
	w := newWorld(t)
	form := w.newBase("Intake.dbase", formDoc)
	url := "/api/bases/" + form.Id + "/forms/v_form/submit"

	code, _ := w.post(url, w.member, `{"cells":{"f_kind":"k_idea"}}`)
	if code != http.StatusBadRequest {
		t.Fatalf("a missing required answer: %d, want 400", code)
	}
	code, _ = w.post(url, w.member, `{"cells":{"f_name":"Crash","f_kind":"k_bug"}}`)
	if code != http.StatusBadRequest {
		t.Fatalf("a shown conditional question that is required: %d, want 400", code)
	}
	code, _ = w.post(url, w.member, `{"cells":{"f_name":"Idea","f_kind":"k_idea","f_why":"ignored"}}`)
	if code != http.StatusOK {
		t.Fatalf("a hidden conditional question is skipped: %d", code)
	}
	code, body := w.post(url, w.member, `{"cells":{"f_name":"Crash","f_kind":"k_bug","f_why":"it fails"}}`)
	if code != http.StatusOK {
		t.Fatalf("a complete submission: %d %s", code, body)
	}
	var out struct {
		Row struct {
			Data map[string]json.RawMessage `json:"data"`
		} `json:"row"`
	}
	raw, _ := json.Marshal(body)
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(out.Row.Data["f_why"]), "it fails") {
		t.Errorf("row data = %v", out.Row.Data)
	}

	if code, _ := w.post(url, w.member, `{"cells":{"f_name":"x","f_qty":3}}`); code != http.StatusBadRequest {
		t.Errorf("an answer to a question the form does not ask: %d, want 400", code)
	}
	if code, _ := w.post("/api/bases/"+form.Id+"/forms/v_grid/submit", w.member, `{"cells":{}}`); code != http.StatusNotFound {
		t.Errorf("a grid view is not a form: %d, want 404", code)
	}
	if code, _ := w.post(url, w.other, `{"cells":{"f_name":"x"}}`); code != http.StatusForbidden && code != http.StatusNotFound {
		t.Errorf("an outsider: %d, want 403 or 404", code)
	}
}

const fileFormDoc = `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_src","f_file"],
"fields":{
 "f_name":{"id":"f_name","name":"Name","type":"text"},
 "f_src":{"id":"f_src","name":"Source","type":"text"},
 "f_file":{"id":"f_file","name":"File","type":"attachment"}
},"views":{
 "v_form":{"id":"v_form","name":"Form","type":"form","filter":{},"sorts":[],"groups":[],"fields":[],"colors":[],"config":{"maxFileSize":100,"fields":[
   {"id":"f_name","required":true},
   {"id":"f_src","hidden":true},
   {"id":"f_file"}
 ]}}
},"viewOrder":["v_form"],"autoSeq":1}`

func TestFormSubmitHiddenAnswersAndFileCap(t *testing.T) {
	w := newWorld(t)
	form := w.newBase("Uploads.dbase", fileFormDoc)
	url := "/api/bases/" + form.Id + "/forms/v_form/submit"
	small, big := strings.Repeat("a", 64), strings.Repeat("b", 64)
	for sha, size := range map[string]int{small: 50, big: 500} {
		if _, err := w.s.App.DB().NewQuery(`INSERT INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount)
			VALUES ({:id}, '2026-01-01 00:00:00.000Z', '2026-01-01 00:00:00.000Z', {:ws}, {:sha}, {:size}, 'image/png', {:sha}, 0)`).
			Bind(map[string]any{"id": sha[:15], "ws": w.ws.Id, "sha": sha, "size": size}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	// A hidden question takes the answer its link prefilled.
	if code, body := w.post(url, w.member, `{"cells":{"f_name":"a","f_src":"newsletter"}}`); code != http.StatusOK {
		t.Fatalf("a hidden prefilled answer: %d %v", code, body)
	}
	// The stored size counts, not the one the page claims.
	if code, _ := w.post(url, w.member, `{"cells":{"f_name":"b","f_file":[{"blob":"`+big+`","name":"big.png","size":1}]}}`); code != http.StatusRequestEntityTooLarge {
		t.Errorf("a file over the form's cap: %d, want 413", code)
	}
	code, body := w.post(url, w.member, `{"cells":{"f_name":"c","f_file":[{"blob":"`+small+`","name":"small.png","size":999,"mime":"image/png"}]}}`)
	if code != http.StatusOK {
		t.Fatalf("a file within the cap: %d %v", code, body)
	}
	if !strings.Contains(string(body["row"]), `"size":50`) {
		t.Errorf("the stored file keeps the claimed size: %s", body["row"])
	}
}
