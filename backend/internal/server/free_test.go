// @file free_test.go
// @description Tests on the full server that emptying the trash frees the space by itself: the endpoint queues the job, the job removes the bytes, and the storage report follows.
package server

import (
	"net/http"
	"net/url"
	"testing"
	"time"

	"drift/internal/config"
	"drift/internal/testutil"
)

func TestEmptyingTheTrashFreesTheSpace(t *testing.T) {
	s := newTestServer(t, config.Config{JobWorkers: 2})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	ws := testutil.CreateWorkspace(t, s.App, user, "Team")
	token := testutil.Token(t, user)

	body := "--b\r\nContent-Disposition: form-data; name=\"workspace\"\r\n\r\n" + ws.Id +
		"\r\n--b\r\nContent-Disposition: form-data; name=\"files\"; filename=\"big.txt\"\r\nContent-Type: text/plain\r\n\r\n" +
		string(make([]byte, 1000)) + "\r\n--b--\r\n"
	rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: token, Body: body, ContentType: "multipart/form-data; boundary=b"})
	var id string
	if err := s.App.DB().NewQuery("SELECT id FROM items WHERE name = 'big.txt'").Row(&id); err != nil {
		t.Fatalf("the upload left no item: %v (%s)", err, rec.Body)
	}
	// The file was uploaded a while ago: bytes that just arrived are on hold.
	if _, err := s.App.DB().NewQuery("UPDATE blobs SET updated = '2020-01-01 00:00:00.000Z'").Execute(); err != nil {
		t.Fatal(err)
	}
	used := func() (used, clearing float64) {
		t.Helper()
		rep := decode(t, s.Get("/api/workspaces/"+ws.Id+"/storage", token))
		return rep["used"].(float64), rep["clearing"].(map[string]any)["bytes"].(float64)
	}
	before, _ := used()

	if rec := s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/items/" + id, Token: token}); rec.Code != http.StatusNoContent {
		t.Fatalf("delete = %d %s", rec.Code, rec.Body)
	}
	if rec := s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/trash?workspace=" + url.QueryEscape(ws.Id), Token: token}); rec.Code != http.StatusOK {
		t.Fatalf("empty trash = %d %s", rec.Code, rec.Body)
	}
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		now, clearing := used()
		if now == before-1000 && clearing == 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("used %v of %v before, clearing %v: the space did not come free", now, before, clearing)
		}
	}
}
