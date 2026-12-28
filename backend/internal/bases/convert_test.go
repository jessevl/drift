// @file convert_test.go
// @description Tests of the field conversion endpoint (preview, rewrite, kept text, restore, errors) and of the server-side read-only field and view lock rules.
package bases_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"drift/internal/bases"
	"drift/internal/testutil"
)

func (w *world) convert(token, fid, body string) (int, bases.ConvertResult) {
	w.t.Helper()
	code, raw := w.post("/api/bases/"+w.base.Id+"/fields/"+fid+"/convert", token, body)
	var out bases.ConvertResult
	if code == http.StatusOK {
		b, _ := json.Marshal(raw)
		if err := json.Unmarshal(b, &out); err != nil {
			w.t.Fatal(err)
		}
	}
	return code, out
}

func (w *world) fieldType(fid string) string {
	w.t.Helper()
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		w.t.Fatal(err)
	}
	var doc struct {
		Fields map[string]struct {
			Type string `json:"type"`
		} `json:"fields"`
	}
	if err := json.Unmarshal([]byte(rec.GetString("doc")), &doc); err != nil {
		w.t.Fatal(err)
	}
	return doc.Fields[fid].Type
}

const (
	row1 = "aaaaaaaaaaaaaa1"
	row2 = "aaaaaaaaaaaaaa2"
	row3 = "aaaaaaaaaaaaaa3"
	row4 = "aaaaaaaaaaaaaa4"
	row5 = "aaaaaaaaaaaaaa5"
)

func TestConvertPreviewChangesNothing(t *testing.T) {
	w := newWorld(t)
	w.seed()
	code, res := w.convert(w.member, "f_qty", `{"type":"text"}`)
	if code != http.StatusOK {
		t.Fatalf("convert = %d", code)
	}
	if res.Applied || res.Converted != 4 || res.Unchanged != 0 || res.Failed != 0 {
		t.Fatalf("preview = %+v", res)
	}
	if len(res.Samples) == 0 || string(res.Samples[0].Before) != "5" && string(res.Samples[0].Before) != "3" && string(res.Samples[0].Before) != "9" {
		t.Errorf("samples = %+v", res.Samples)
	}
	if w.fieldType("f_qty") != "number" || string(w.row(row1).Data["f_qty"]) != "5" {
		t.Error("a preview changed the base")
	}
}

func TestConvertNumberToTextAndBack(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if code, res := w.convert(w.member, "f_qty", `{"type":"text","apply":true}`); code != http.StatusOK || !res.Applied || res.Converted != 4 {
		t.Fatalf("apply = %d %+v", code, res)
	}
	if w.fieldType("f_qty") != "text" || string(w.row(row1).Data["f_qty"]) != `"5"` {
		t.Fatalf("after: type %s cell %s", w.fieldType("f_qty"), w.row(row1).Data["f_qty"])
	}
	if _, has := w.row(row3).Data["f_qty"]; has {
		t.Error("an empty cell got a value")
	}
	// Back to a number: "5" parses again.
	if code, res := w.convert(w.member, "f_qty", `{"type":"number","apply":true}`); code != http.StatusOK || res.Converted != 4 || res.Failed != 0 {
		t.Fatalf("back = %d %+v", code, res)
	}
	if string(w.row(row5).Data["f_qty"]) != "9" {
		t.Errorf("cell = %s", w.row(row5).Data["f_qty"])
	}
}

func TestConvertKeepsTextOfCellsThatDoNotFitAndRestoresIt(t *testing.T) {
	w := newWorld(t)
	w.seed()
	code, res := w.convert(w.member, "f_name", `{"type":"number"}`)
	if code != http.StatusOK || res.Failed != 5 || res.Converted != 0 {
		t.Fatalf("preview = %d %+v", code, res)
	}
	if res.Samples[0].Status != "failed" || res.Samples[0].Kept == "" {
		t.Errorf("sample = %+v", res.Samples[0])
	}
	if code, res = w.convert(w.member, "f_name", `{"type":"number","apply":true}`); code != http.StatusOK || !res.Applied {
		t.Fatalf("apply = %d", code)
	}
	r := w.row(row1)
	if _, has := r.Data["f_name"]; has {
		t.Errorf("the cell was not cleared: %s", r.Data["f_name"])
	}
	if string(r.Data["~f_name"]) != `"Apple"` {
		t.Fatalf("kept text = %s", r.Data["~f_name"])
	}
	// Converting back to text restores what was kept.
	if code, res = w.convert(w.member, "f_name", `{"type":"text","apply":true}`); code != http.StatusOK || res.Converted != 5 {
		t.Fatalf("back = %d %+v", code, res)
	}
	r = w.row(row1)
	if string(r.Data["f_name"]) != `"Apple"` {
		t.Errorf("cell = %s", r.Data["f_name"])
	}
	if _, has := r.Data["~f_name"]; has {
		t.Error("the kept text stayed after the restore")
	}
}

func TestConvertChoiceFields(t *testing.T) {
	w := newWorld(t)
	w.seed()
	// A multi-select to a select: one value converts, two do not and keep their names.
	code, res := w.convert(w.member, "f_tags", `{"type":"select","apply":true}`)
	if code != http.StatusOK || res.Converted != 2 || res.Failed != 2 {
		t.Fatalf("tags = %d %+v", code, res)
	}
	if string(w.row(row1).Data["f_tags"]) != `"t_a"` {
		t.Errorf("single tag = %s", w.row(row1).Data["f_tags"])
	}
	if string(w.row(row2).Data["~f_tags"]) != `"Alpha, Beta"` {
		t.Errorf("kept = %s", w.row(row2).Data["~f_tags"])
	}
	// A status to a multi-select keeps the option ids.
	if code, res = w.convert(w.member, "f_stat", `{"type":"multiSelect","apply":true}`); code != http.StatusOK || res.Converted != 4 {
		t.Fatalf("status = %d %+v", code, res)
	}
	if string(w.row(row1).Data["f_stat"]) != `["o_todo"]` {
		t.Errorf("status cell = %s", w.row(row1).Data["f_stat"])
	}
}

func TestConvertTextToSelectCreatesOptions(t *testing.T) {
	w := newWorld(t)
	w.seed()
	w.apply(
		bases_set(row1, "f_url", "Red"), bases_set(row2, "f_url", "red"), bases_set(row3, "f_url", "Blue"),
	)
	code, res := w.convert(w.member, "f_url", `{"type":"select","apply":true}`)
	if code != http.StatusOK || res.Converted != 3 || len(res.NewOptions) != 2 {
		t.Fatalf("convert = %d %+v", code, res)
	}
	a, b := w.row(row1).Data["f_url"], w.row(row2).Data["f_url"]
	if string(a) != string(b) || !strings.HasPrefix(string(a), `"o_`) {
		t.Errorf("Red and red should share an option: %s %s", a, b)
	}
	var cfg struct {
		Options []bases.Option `json:"options"`
	}
	if err := json.Unmarshal(res.Config, &cfg); err != nil || len(cfg.Options) != 2 {
		t.Errorf("config = %s", res.Config)
	}
}

func bases_set(row, field string, v any) bases.Op {
	return bases.Op{Op: "set", ID: row, Cells: map[string]bases.CellIn{field: cell(v, hlc(5, "aa"))}}
}

func TestConvertDates(t *testing.T) {
	w := newWorld(t)
	w.seed()
	w.apply(bases_set(row1, "f_url", "2026-05-04"), bases_set(row2, "f_url", "4 May 2026"), bases_set(row3, "f_url", "next week"))
	code, res := w.convert(w.member, "f_url", `{"type":"date","apply":true}`)
	if code != http.StatusOK || res.Converted != 1 || res.Unchanged != 1 || res.Failed != 1 {
		// "2026-05-04" is already the ISO text: unchanged. "4 May 2026" converts.
		t.Fatalf("convert = %d %+v", code, res)
	}
	if string(w.row(row2).Data["f_url"]) != `"2026-05-04"` {
		t.Errorf("date = %s", w.row(row2).Data["f_url"])
	}
	if string(w.row(row3).Data["~f_url"]) != `"next week"` {
		t.Errorf("kept = %s", w.row(row3).Data["~f_url"])
	}
}

func TestConvertDateRanges(t *testing.T) {
	w := newWorld(t)
	w.seed()
	w.apply(bases_set(row1, "f_url", "2026-05-04 to 2026-05-09"), bases_set(row2, "f_url", "9 May 2026 – 4 May 2026"), bases_set(row3, "f_url", "2026-05-04 to 2026-05-04"))
	code, res := w.convert(w.member, "f_url", `{"type":"date","apply":true}`)
	if code != http.StatusOK || res.Converted != 3 || res.Failed != 0 {
		t.Fatalf("convert = %d %+v", code, res)
	}
	want := map[string]string{row1: `{"end":"2026-05-09","start":"2026-05-04"}`, row2: `{"end":"2026-05-09","start":"2026-05-04"}`, row3: `"2026-05-04"`}
	for id, v := range want {
		if got := string(w.row(id).Data["f_url"]); got != v {
			t.Errorf("row %s = %s, want %s", id, got, v)
		}
	}
}

func TestConvertRejectsWhatItCannotDo(t *testing.T) {
	w := newWorld(t)
	w.seed()
	for name, c := range map[string]struct {
		token, fid, body string
		want             int
	}{
		"same type":     {w.member, "f_qty", `{"type":"number"}`, http.StatusBadRequest},
		"computed":      {w.member, "f_auto", `{"type":"text"}`, http.StatusBadRequest},
		"attachment":    {w.member, "f_files", `{"type":"text"}`, http.StatusBadRequest},
		"unknown field": {w.member, "f_nope", `{"type":"text"}`, http.StatusNotFound},
		"deleted field": {w.member, "f_gone", `{"type":"number"}`, http.StatusNotFound},
		"unknown type":  {w.member, "f_qty", `{"type":"banana"}`, http.StatusBadRequest},
		"outsider":      {w.other, "f_qty", `{"type":"text"}`, http.StatusForbidden},
		"anonymous":     {"", "f_qty", `{"type":"text"}`, http.StatusUnauthorized},
	} {
		if code, _ := w.convert(c.token, c.fid, c.body); code != c.want {
			t.Errorf("%s: %d, want %d", name, code, c.want)
		}
	}
}

func TestReadOnlyFieldsRefuseRowWrites(t *testing.T) {
	w := newWorld(t)
	doc := strings.Replace(testDoc, `"f_qty":{"id":"f_qty","name":"Qty","type":"number"}`, `"f_qty":{"id":"f_qty","name":"Qty","type":"number","readOnly":true}`, 1)
	if doc == testDoc {
		t.Fatal("the schema was not changed")
	}
	rec := w.newBase("Locked.dbase", doc)
	w.base = rec
	res := w.apply(bases.Op{Op: "create", ID: row1, Cells: map[string]bases.CellIn{"f_name": cell("a", hlc(1, "aa")), "f_qty": cell(4, hlc(1, "aa"))}})
	if len(res.Rejected) != 1 || !strings.HasPrefix(res.Rejected[0].Error, bases.ErrReadOnlyField) {
		t.Fatalf("rejected = %+v", res.Rejected)
	}
	res = w.apply(bases.Op{Op: "create", ID: row2, Cells: map[string]bases.CellIn{"f_name": cell("b", hlc(1, "aa"))}})
	if len(res.Rejected) != 0 {
		t.Fatalf("a row without the read-only field was rejected: %+v", res.Rejected)
	}
	res = w.apply(bases_set(row2, "f_qty", 9))
	if len(res.Rejected) != 1 {
		t.Fatalf("set on a read-only field: %+v", res.Rejected)
	}
	if _, has := w.row(row2).Data["f_qty"]; has {
		t.Error("the read-only cell was written")
	}
	// Over HTTP the rejection is listed in the reply.
	code, out := w.post("/api/bases/"+rec.Id+"/rows/batch", w.member, `{"ops":[{"op":"set","id":"`+row2+`","cells":{"f_qty":{"v":1,"hlc":"000000000000009:000000:aa"}}}]}`)
	if code != http.StatusOK || !strings.Contains(string(out["rejected"]), "read-only") {
		t.Errorf("batch = %d %s", code, out["rejected"])
	}
}

func TestLockedViewsAreEnforcedOnTheGenericUpdate(t *testing.T) {
	w := newWorld(t)
	locked := strings.Replace(testDoc, `"v_grid":{"id":"v_grid","name":"Grid","type":"grid",`, `"v_grid":{"id":"v_grid","name":"Grid","type":"grid","locked":true,"lockedBy":"someone",`, 1)
	rec := w.newBase("Views.dbase", locked)
	w.base = rec

	plain := testutil.CreateUser(t, w.s.App, "plain@example.com")
	testutil.AddMember(t, w.s.App, w.ws, plain, "member")
	plainToken := testutil.Token(t, plain)
	put := func(token, doc string) int {
		body, _ := json.Marshal(map[string]any{"doc": json.RawMessage(doc)})
		return w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/collections/items/records/" + rec.Id, Token: token, Body: string(body)}).Code
	}
	renamed := strings.Replace(locked, `"name":"Grid"`, `"name":"Renamed"`, 1)
	if code := put(w.member, renamed); code != http.StatusForbidden {
		t.Errorf("rename of a locked view = %d", code)
	}
	unlocked := strings.Replace(locked, `"locked":true,"lockedBy":"someone",`, ``, 1)
	if code := put(plainToken, unlocked); code != http.StatusForbidden {
		t.Errorf("unlock by a member who did not lock it = %d", code)
	}
	if code := put(plainToken, renamed); code != http.StatusForbidden {
		t.Errorf("rename by a plain member = %d", code)
	}
	if code := put(w.member, unlocked); code != http.StatusOK {
		t.Errorf("unlock by an admin = %d", code)
	}
	other := strings.Replace(locked, `"autoSeq":1`, `"autoSeq":2`, 1)
	if code := put(w.member, other); code != http.StatusOK {
		t.Errorf("a change outside the locked view = %d", code)
	}
}
