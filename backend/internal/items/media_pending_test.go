// @file media_pending_test.go
// @description Tests GET /api/media/pending: it counts the open thumbnail jobs of the asked workspace only, and only for members.
package items_test

import (
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
)

func TestMediaPendingCountsOpenThumbnailJobs(t *testing.T) {
	a := newAPI(t)
	for _, j := range [][4]string{
		{"j1", a.ws.Id, "thumbnail", "pending"}, {"j2", a.ws.Id, "thumbnail", "running"},
		{"j3", a.ws.Id, "thumbnail", "done"}, {"j4", a.ws.Id, "thumbnail", "failed"},
		{"j5", a.ws.Id, "extract", "pending"}, {"j6", "elsewhere", "thumbnail", "pending"},
	} {
		if _, err := a.s.App.DB().NewQuery("INSERT INTO jobs (id, workspace, type, target, state) VALUES ({:id}, {:ws}, {:type}, {:id}, {:state})").
			Bind(dbx.Params{"id": j[0], "ws": j[1], "type": j[2], "state": j[3]}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	url := "/api/media/pending?workspace=" + a.ws.Id
	if got := a.get(url)["thumbnails"].(float64); got != 2 {
		t.Errorf("thumbnails = %v, want 2", got)
	}
	if code, _ := a.call("GET", url, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("an outsider: %d", code)
	}
}
