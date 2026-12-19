// @file convert_export_test.go
// @description Test that exports carry the text a field conversion kept for cells that did not fit.
package bases_test

import (
	"net/http"
	"strings"
	"testing"
)

func TestExportShowsTextKeptByAConversion(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if code, _ := w.convert(w.member, "f_name", `{"type":"number","apply":true}`); code != http.StatusOK {
		t.Fatalf("convert = %d", code)
	}
	_, csv := w.get("/api/bases/"+w.base.Id+"/export?format=csv", w.member)
	if !strings.Contains(csv, "Apple") {
		t.Errorf("csv lost the kept text:\n%s", csv)
	}
	_, raw := w.get("/api/bases/"+w.base.Id+"/export?format=csv&values=raw", w.member)
	if strings.Contains(raw, "Apple") {
		t.Errorf("a raw export shows kept text:\n%s", raw)
	}
	_, js := w.get("/api/bases/"+w.base.Id+"/export?format=json", w.member)
	if !strings.Contains(js, `"Apple"`) {
		t.Errorf("json lost the kept text:\n%s", js)
	}
}
