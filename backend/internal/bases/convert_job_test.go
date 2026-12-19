// @file convert_job_test.go
// @description Tests of resumable field conversions (the converting marker, the 409 for another target, the resume) and of the read-only rule for imports and form submissions.
package bases_test

import (
	"net/http"
	"strings"
	"testing"

	"drift/internal/bases"
)

// pendingDoc is the test schema with a conversion of f_qty to text that started and did not finish.
func pendingDoc(t *testing.T) string {
	t.Helper()
	doc := strings.Replace(testDoc, `"version":1`, `"version":1,"converting":{"f_qty":{"to":"text","since":"2026-10-22 08:00:00.000Z"}}`, 1)
	if doc == testDoc {
		t.Fatal("the schema was not changed")
	}
	return doc
}

func (w *world) docHasMarker() bool {
	w.t.Helper()
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		w.t.Fatal(err)
	}
	return strings.Contains(rec.GetString("doc"), `"converting"`)
}

func TestConvertMarkerIsSetAndClearedWithTheType(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if code, _ := w.convert(w.member, "f_qty", `{"type":"text","apply":true}`); code != http.StatusOK {
		t.Fatalf("convert = %d", code)
	}
	if w.fieldType("f_qty") != "text" || w.docHasMarker() {
		t.Fatalf("type %s, marker %v", w.fieldType("f_qty"), w.docHasMarker())
	}
}

func TestPendingConversionCanOnlyBeFinishedWithItsTarget(t *testing.T) {
	w := newWorld(t)
	w.base = w.newBase("Pending.dbase", pendingDoc(t))
	w.seed()
	if len(w.base0().Doc.Converting) != 1 {
		t.Fatal("the marker was not read")
	}
	if code, _ := w.convert(w.member, "f_qty", `{"type":"checkbox","apply":true}`); code != http.StatusConflict {
		t.Fatalf("another target while converting = %d, want 409", code)
	}
	if w.fieldType("f_qty") != "number" {
		t.Fatal("the refused request changed the field")
	}
	// The same target finishes it, whatever config the retry sent.
	if code, res := w.convert(w.member, "f_qty", `{"type":"text","apply":true}`); code != http.StatusOK || !res.Applied {
		t.Fatalf("finish = %d %+v", code, res)
	}
	if w.fieldType("f_qty") != "text" || w.docHasMarker() {
		t.Fatalf("type %s, marker %v", w.fieldType("f_qty"), w.docHasMarker())
	}
	if string(w.row(row1).Data["f_qty"]) != `"5"` {
		t.Errorf("cell = %s", w.row(row1).Data["f_qty"])
	}
}

func TestResumeConversionsFinishesWhatAJobLeftOpen(t *testing.T) {
	w := newWorld(t)
	w.base = w.newBase("Pending.dbase", pendingDoc(t))
	w.seed()
	if err := bases.ResumeConversions(w.s.App, w.base.Id); err != nil {
		t.Fatal(err)
	}
	if w.fieldType("f_qty") != "text" || w.docHasMarker() {
		t.Fatalf("type %s, marker %v", w.fieldType("f_qty"), w.docHasMarker())
	}
	if string(w.row(row2).Data["f_qty"]) == "" {
		t.Error("the rows were not converted")
	}
	// Nothing pending: a second run is a no-op.
	if err := bases.ResumeConversions(w.s.App, w.base.Id); err != nil {
		t.Fatal(err)
	}
}

func TestImportDropsCellsOfReadOnlyFields(t *testing.T) {
	w := newWorld(t)
	doc := strings.Replace(testDoc, `"f_qty":{"id":"f_qty","name":"Qty","type":"number"}`, `"f_qty":{"id":"f_qty","name":"Qty","type":"number","readOnly":true}`, 1)
	w.base = w.newBase("Locked.dbase", doc)
	code, body := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh2&final=1", w.member, ndjson(3, 0))
	if code != http.StatusOK {
		t.Fatalf("import = %d %s", code, body)
	}
	if !strings.Contains(body, `"rows":3`) || !strings.Contains(body, `"dropped":3`) || !strings.Contains(body, "read-only") {
		t.Fatalf("report = %s", body)
	}
	res, err := bases.Query(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range res.Rows {
		if _, has := r.Data["f_qty"]; has {
			t.Errorf("row %s has a read-only cell", r.ID)
		}
		if _, has := r.Data["f_name"]; !has {
			t.Errorf("row %s lost its other cells", r.ID)
		}
	}
}

func TestFormSubmitRefusesReadOnlyFields(t *testing.T) {
	w := newWorld(t)
	doc := strings.Replace(formDoc, `"f_why":{"id":"f_why","name":"Why","type":"text"}`, `"f_why":{"id":"f_why","name":"Why","type":"text","readOnly":true}`, 1)
	form := w.newBase("Intake.dbase", doc)
	url := "/api/bases/" + form.Id + "/forms/v_form/submit"
	if code, _ := w.post(url, w.member, `{"cells":{"f_name":"Crash","f_kind":"k_bug","f_why":"forced"}}`); code != http.StatusBadRequest {
		t.Fatalf("an answer to a read-only field = %d, want 400", code)
	}
	if code, _ := w.post(url, w.member, `{"cells":{"f_name":"Idea","f_kind":"k_idea"}}`); code != http.StatusOK {
		t.Fatalf("a submission without it = %d, want 200", code)
	}
}
