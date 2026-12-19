// @file editpin_test.go
// @description Retention keeps the original of a photo edit (a version another version names as editBase) past the policy, prunes it once no edit refers to it, and the version list marks edits.
package versions_test

import (
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/versions"
)

func TestRetentionKeepsTheBaseOfAnEdit(t *testing.T) {
	w := newWorld(t)
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	id := w.fileWith("photo.jpg", [][]byte{content(1, 50), content(2, 50), content(3, 50)}, 24*time.Hour, now.Add(-100*24*time.Hour))
	var ids []string
	if err := w.s.App.DB().NewQuery("SELECT id FROM file_versions WHERE item = {:i} ORDER BY rowid").Bind(dbx.Params{"i": id}).Column(&ids); err != nil {
		t.Fatal(err)
	}
	// The current version (ids[2]) is an edit of the first one.
	if _, err := w.s.App.DB().NewQuery(`UPDATE file_versions SET editBase = {:b}, meta = {:m} WHERE id = {:v}`).
		Bind(dbx.Params{"b": ids[0], "m": `{"edit":{"v":1,"recipe":{"v":1},"base":"` + ids[0] + `"}}`, "v": ids[2]}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.ws.Set("settings", `{"versions":{"keep":1,"days":0}}`)
	if err := w.s.App.Save(w.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := versions.Prune(w.s.App, now); err != nil {
		t.Fatal(err)
	}
	if w.versionCountOf(ids[0]) != 1 || w.versionCountOf(ids[1]) != 0 {
		t.Fatalf("after pruning: base kept %d, middle kept %d; want the base only", w.versionCountOf(ids[0]), w.versionCountOf(ids[1]))
	}

	code, body := w.call(http.MethodGet, "/api/items/"+id+"/versions", w.token, "")
	if code != http.StatusOK {
		t.Fatalf("list: %d", code)
	}
	for _, v := range versionList(body) {
		if edited, _ := v["edited"].(bool); edited != (v["id"] == ids[2]) {
			t.Errorf("version %v edited = %v", v["id"], v["edited"])
		}
	}

	// Once nothing refers to it (the edit is no longer an edit), the base is an ordinary old version.
	if _, err := w.s.App.DB().NewQuery(`UPDATE file_versions SET editBase = '', meta = NULL WHERE id = {:v}`).Bind(dbx.Params{"v": ids[2]}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := versions.Prune(w.s.App, now); err != nil {
		t.Fatal(err)
	}
	if w.versionCountOf(ids[0]) != 0 {
		t.Error("the base survived although no edit refers to it")
	}
}
