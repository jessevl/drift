// @file media_http_test.go
// @description Tests the media endpoints over HTTP: the new query parameters, the summary and its 304, and that members only.
package items_test

import (
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func TestMediaSummaryEndpointAnswers304AndSeesNewUploads(t *testing.T) {
	a := newAPI(t)
	mk := func(name, takenAt string) string {
		id := a.create("", name, "file")
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = {:t} WHERE id = {:id}").Bind(dbx.Params{"t": takenAt, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
		return id
	}
	mk("a.jpg", "2026-09-10 10:00:00.000Z")
	mk("b.jpg", "2026-10-10 10:00:00.000Z")
	url := "/api/media/summary?workspace=" + a.ws.Id + "&months=2026-10"

	rec := a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member})
	etag := rec.Header().Get("ETag")
	if rec.Code != http.StatusOK || etag == "" {
		t.Fatalf("first request: %d %s", rec.Code, rec.Body.String())
	}
	_, body := a.decode(rec)
	months := body["months"].([]any)
	if len(months) != 2 || months[0].(map[string]any)["month"] != "2026-10" || months[0].(map[string]any)["cover"] == nil {
		t.Errorf("months = %v", months)
	}
	rec = a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member, Headers: map[string]string{"If-None-Match": etag}})
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Errorf("matching validator: %d", rec.Code)
	}
	mk("c.jpg", "2026-10-11 10:00:00.000Z") // a record create bumps the revision
	rec = a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member, Headers: map[string]string{"If-None-Match": etag}})
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") == etag {
		t.Errorf("after an upload: %d", rec.Code)
	}
	if code, _ := a.call("GET", url, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("an outsider: %d", code)
	}
	if code, _ := a.call("GET", "/api/media/summary?workspace="+a.ws.Id+"&months=bad", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad months: %d", code)
	}
}

func TestMediaEndpointDirAtAndFilters(t *testing.T) {
	a := newAPI(t)
	ids := map[string]string{}
	for name, taken := range map[string]string{"a.jpg": "2026-08-01 10:00:00.000Z", "b.jpg": "2026-09-01 10:00:00.000Z", "c.jpg": "2026-10-01 10:00:00.000Z"} {
		id := a.create("", name, "file")
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = {:t} WHERE id = {:id}").Bind(dbx.Params{"t": taken, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
		ids[name] = id
	}
	base := "/api/media?workspace=" + a.ws.Id
	same(t, a.idsOf(a.get(base+"&at=2026-09")), []string{ids["b.jpg"], ids["a.jpg"]})
	jump := a.get(base + "&at=2026-09&limit=1")
	prev, _ := jump["prevCursor"].(string)
	if prev == "" {
		t.Fatalf("a jump below the newest month has a prevCursor: %v", jump)
	}
	same(t, a.idsOf(a.get(base+"&dir=newer&cursor="+prev)), []string{ids["c.jpg"]})

	if code, _ := a.call("POST", "/api/items/"+ids["a.jpg"]+"/state", a.member, `{"starred":true}`); code != 200 {
		t.Fatal(code)
	}
	same(t, a.idsOf(a.get(base+"&starred=1")), []string{ids["a.jpg"]})
	for _, bad := range []string{"&dir=sideways", "&at=2026-13-45x", "&kind=video&screenshot=1"} {
		if code, _ := a.call("GET", base+bad, a.member, ""); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
}
