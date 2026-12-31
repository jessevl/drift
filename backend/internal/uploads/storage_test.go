// @file storage_test.go
// @description Tests the storage report: used and quota, the breakdown by kind, the trash, the largest files, the retention in effect, and access.
package uploads_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"drift/internal/items"
	"drift/internal/testutil"
)

func TestStorageReport(t *testing.T) {
	e := newEnv(t, 10_000)
	e.upload("big.png", "", "suffix", strings.Repeat("p", 3000))
	e.upload("small.txt", "", "suffix", strings.Repeat("t", 100))
	gone := e.upload("gone.zip", "", "suffix", strings.Repeat("z", 500))
	var res struct {
		Item string `json:"item"`
	}
	_ = json.Unmarshal(gone.Body.Bytes(), &res)
	if res.Item == "" {
		// The tus completion reports the item in the upload result headers instead; find it by name.
		if err := e.s.App.DB().NewQuery("SELECT id FROM items WHERE name = 'gone.zip'").Row(&res.Item); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := items.SoftDelete(e.s.App, res.Item); err != nil {
		t.Fatal(err)
	}

	rec := e.s.Do(testutil.Request{Method: "GET", URL: "/api/workspaces/" + e.ws.Id + "/storage", Token: e.member})
	if rec.Code != http.StatusOK {
		t.Fatalf("storage = %d %s", rec.Code, rec.Body.String())
	}
	var rep struct {
		Used, Quota int64
		Breakdown   []struct {
			Kind         string
			Count, Bytes int64
		}
		Trash    struct{ Count, Bytes int64 }
		Clearing struct {
			Kind         string
			Count, Bytes int64
		}
		Largest []struct {
			Name string
			Size int64
		}
		Retention struct{ Keep, Days int }
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rep); err != nil {
		t.Fatal(err)
	}
	if rep.Used != 3600 || rep.Quota != 10_000 {
		t.Errorf("used %d quota %d, want 3600 and 10000", rep.Used, rep.Quota)
	}
	kinds := map[string]int64{}
	for _, k := range rep.Breakdown {
		kinds[k.Kind] = k.Bytes
	}
	if kinds["images"] != 3000 || kinds["documents"] != 100 || kinds["archives"] != 0 {
		t.Errorf("breakdown = %v", rep.Breakdown)
	}
	if rep.Trash.Count != 1 || rep.Trash.Bytes != 500 {
		t.Errorf("trash = %+v", rep.Trash)
	}
	if len(rep.Largest) != 2 || rep.Largest[0].Name != "big.png" || rep.Largest[0].Size != 3000 {
		t.Errorf("largest = %+v", rep.Largest)
	}
	if rep.Retention.Keep != 20 || rep.Retention.Days != 30 {
		t.Errorf("retention = %+v", rep.Retention)
	}

	for token, want := range map[string]int{e.outsider: http.StatusForbidden, "": http.StatusUnauthorized} {
		if rec := e.s.Do(testutil.Request{Method: "GET", URL: "/api/workspaces/" + e.ws.Id + "/storage", Token: token}); rec.Code != want {
			t.Errorf("token %q = %d, want %d", token, rec.Code, want)
		}
	}
}

func TestStorageReportSaysWhatIsBeingCleared(t *testing.T) {
	e := newEnv(t, 10_000)
	e.upload("gone.zip", "", "suffix", strings.Repeat("z", 500))
	report := func() (trash, clearing, used int64) {
		t.Helper()
		rep, err := e.svc.Storage(e.ws.Id)
		if err != nil {
			t.Fatal(err)
		}
		return rep.Trash.Bytes, rep.Clearing.Bytes, rep.Used
	}
	var id string
	if err := e.s.App.DB().NewQuery("SELECT id FROM items WHERE name = 'gone.zip'").Row(&id); err != nil {
		t.Fatal(err)
	}
	if _, clearing, _ := report(); clearing != 0 {
		t.Errorf("clearing %d while the file is there", clearing)
	}
	if _, err := items.SoftDelete(e.s.App, id); err != nil {
		t.Fatal(err)
	}
	if trash, clearing, used := report(); trash != 500 || clearing != 0 || used != 500 {
		t.Errorf("in the trash: trash %d clearing %d used %d, want 500, 0 and 500", trash, clearing, used)
	}
	if err := items.DeleteForever(e.s.App, id); err != nil {
		t.Fatal(err)
	}
	if trash, clearing, used := report(); trash != 0 || clearing != 500 || used != 500 {
		t.Errorf("deleted for good: trash %d clearing %d used %d, want 0, 500 and 500", trash, clearing, used)
	}
}
