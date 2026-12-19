// @file listing_http_test.go
// @description Tests the read endpoints over HTTP: the listing's ETag and 304, and membership for counts and the trash listing.
package items_test

import (
	"net/http"
	"testing"

	"drift/internal/testutil"
)

func TestListingAnswers304ToAMatchingValidator(t *testing.T) {
	a := newAPI(t)
	folder := a.create("", "Docs", "folder")
	a.create(folder, "One.dpage", "page")
	url := "/api/folders/" + folder + "/children?view=table"

	rec := a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member})
	etag := rec.Header().Get("ETag")
	if rec.Code != http.StatusOK || etag == "" || rec.Header().Get("Cache-Control") != "private, no-cache" {
		t.Fatalf("first request: %d etag=%q", rec.Code, etag)
	}
	rec = a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member, Headers: map[string]string{"If-None-Match": etag}})
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Errorf("matching validator: %d", rec.Code)
	}
	a.create(folder, "Two.dpage", "page")
	rec = a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member, Headers: map[string]string{"If-None-Match": etag}})
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") == etag {
		t.Errorf("after a change: %d", rec.Code)
	}
	if code, _ := a.call("GET", url, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("an outsider must not learn anything, even a 304: %d", code)
	}
}

func TestTrashAndCountsEndpointsNeedMembership(t *testing.T) {
	a := newAPI(t)
	folder := a.create("", "Docs", "folder")
	for _, url := range []string{"/api/trash?workspace=" + a.ws.Id, "/api/folders/" + folder + "/counts"} {
		if code, _ := a.call("GET", url, "", ""); code != http.StatusUnauthorized {
			t.Errorf("%s anonymous: %d", url, code)
		}
		if code, _ := a.call("GET", url, a.outsider, ""); code != http.StatusForbidden {
			t.Errorf("%s outsider: %d", url, code)
		}
		if code, _ := a.call("GET", url, a.member, ""); code != http.StatusOK {
			t.Errorf("%s member: %d", url, code)
		}
	}
}

func TestBrowseEndpointsCheckAuthenticationAndMembership(t *testing.T) {
	a := newAPI(t)
	file := a.create("", "x.dpage", "page")
	for _, url := range []string{
		"/api/media?workspace=" + a.ws.Id,
		"/api/duplicates?workspace=" + a.ws.Id,
	} {
		if code, _ := a.call("GET", url, "", ""); code != http.StatusUnauthorized {
			t.Errorf("%s anonymous: %d", url, code)
		}
		if code, _ := a.call("GET", url, a.outsider, ""); code != http.StatusForbidden {
			t.Errorf("%s outsider: %d", url, code)
		}
		if code, _ := a.call("GET", url, a.member, ""); code != http.StatusOK {
			t.Errorf("%s member: %d", url, code)
		}
	}
	for _, url := range []string{"/api/duplicates/keep"} {
		body := `{"item":"` + file + `"}`
		if code, _ := a.call("POST", url, "", body); code != http.StatusUnauthorized {
			t.Errorf("%s anonymous: %d", url, code)
		}
		if code, _ := a.call("POST", url, a.outsider, body); code != http.StatusForbidden {
			t.Errorf("%s outsider: %d", url, code)
		}
	}
	if code, _ := a.call("POST", "/api/duplicates/keep", a.member, `{"item":"`+file+`"}`); code != http.StatusBadRequest {
		t.Errorf("keeping a page: %d", code)
	}
	if code, _ := a.call("GET", "/api/media?workspace="+a.ws.Id+"&kind=sound", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad kind: %d", code)
	}
}
