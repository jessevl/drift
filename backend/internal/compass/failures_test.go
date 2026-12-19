// @file failures_test.go
// @description Tests that one input Compass cannot handle fails alone: a rejected picture in a batch is recorded and not sent again while the others are stored, an answer that cannot be read does not stop the run, a model error is tried three times, and only Compass's own trouble (unreachable, busy, loading, the token) ends a run. Also the background line giving up with its context, the Ready call when a model finishes loading, and the saved token going only to the saved address.
package compass_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/compass"
)

func (w *world) attempts(item, task string) int {
	w.t.Helper()
	var n int
	_ = w.s.App.DB().NewQuery(`SELECT COALESCE(MAX(attempts), 0) FROM ai_failures WHERE item = {:item} AND task = {:task}`).
		Bind(dbx.Params{"item": item, "task": task}).Row(&n)
	return n
}

func (w *world) pendingLater() int {
	w.t.Helper()
	var n int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM jobs WHERE type = 'compass' AND state = 'pending' AND runAfter > datetime('now')`).Row(&n)
	return n
}

func TestOneBadInputFailsAloneAndIsNotSentAgain(t *testing.T) {
	w := newWorld(t, true)
	var mu sync.Mutex
	sent := map[string]int{}
	w.fake.answer = func(path string, body map[string]any) (int, string) {
		if path != "/v1/embed" {
			return 0, ""
		}
		mu.Lock()
		defer mu.Unlock()
		code, out := 0, ""
		for _, img := range asStrings(body["images"]) {
			b, _ := base64.StdEncoding.DecodeString(img)
			sent[string(b)]++
			switch {
			case bytes.HasPrefix(b, []byte("BAD")):
				code, out = http.StatusUnprocessableEntity, `{"error":{"code":"unsupported","message":"not a picture"}}`
			case bytes.HasPrefix(b, []byte("GARBLE")) && code == 0:
				code, out = http.StatusOK, `not json`
			}
		}
		for _, text := range asStrings(body["texts"]) {
			sent[text]++
			if strings.Contains(text, "broken") {
				code, out = http.StatusInternalServerError, `{"error":{"code":"model_error","message":"unreadable"}}`
			}
		}
		return code, out
	}
	beach := w.item("IMG_1.jpg", "file", "image/jpeg", "", []byte("BEACH-1"))
	bad := w.item("IMG_2.jpg", "file", "image/jpeg", "", []byte("BAD-2"))
	garbled := w.item("IMG_3.jpg", "file", "image/jpeg", "", []byte("GARBLE-3"))
	broken := w.item("Broken.dpage", "page", "", "a broken page", nil)
	fine := w.item("Pancakes.dpage", "page", "", "the pancake recipe", nil)
	w.run()
	if w.pendingLater() != 0 {
		t.Fatal("a failure of one input ended the run as if Compass were away")
	}
	var done int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM ai_done WHERE item IN ({:a}, {:b})`).Bind(dbx.Params{"a": beach, "b": fine}).Row(&done)
	if done != 2 {
		t.Fatalf("%d of the good inputs stored, want both", done)
	}
	if got := w.attempts(bad, compass.TaskImage); got != compass.MaxFailures {
		t.Fatalf("a rejected picture counts %d failures, want %d (final)", got, compass.MaxFailures)
	}
	if got := w.attempts(garbled, compass.TaskImage); got != 1 {
		t.Fatalf("an unreadable answer counts %d failures, want 1", got)
	}
	if got := w.attempts(broken, compass.TaskText); got != 1 {
		t.Fatalf("a model error counts %d failures, want 1", got)
	}
	// The rejected picture is not sent again; the others are tried until they failed three times.
	w.run()
	w.run()
	w.run()
	mu.Lock()
	badSent, garbledSent := sent["BAD-2"], sent["GARBLE-3"]
	mu.Unlock()
	if badSent != 2 { // once in the batch, once alone
		t.Fatalf("the rejected picture was sent %d times", badSent)
	}
	if garbledSent != 4 { // in the batch and alone, then alone (its batch of one) in two more runs, then left alone
		t.Fatalf("the unreadable picture was sent %d times, want 4", garbledSent)
	}
	if got := w.attempts(broken, compass.TaskText); got != compass.MaxFailures {
		t.Fatalf("the broken page counts %d failures", got)
	}
	// A new version is tried again, and a success forgets the failure.
	w.fake.answer = nil
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET currentVersion = 'v-new' WHERE id = {:id}`).Bind(dbx.Params{"id": bad}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.run()
	if got := w.attempts(bad, compass.TaskImage); got != 0 {
		t.Fatalf("the new version left %d failures", got)
	}
}

func TestRetryIsOnlyForCompassItself(t *testing.T) {
	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()
	_, transport := compass.NewClient(gone.URL, "").Capabilities(context.Background())
	for _, c := range []struct {
		err  error
		want bool
	}{
		{transport, true},
		{&compass.Error{Status: 503, Code: "busy"}, true},
		{&compass.Error{Status: 503, Code: "loading"}, true},
		{&compass.Error{Status: 401, Code: "unauthorized"}, true},
		{&compass.Error{Status: 404, Code: "unknown_task"}, true},
		{&compass.Error{Status: 422, Code: "unsupported"}, false},
		{&compass.Error{Status: 500, Code: "model_error"}, false},
		{&compass.Error{Code: "bad_answer"}, false},
		{errors.New("database is locked"), false},
		{nil, false},
	} {
		if got := compass.Retry(c.err); got != c.want {
			t.Errorf("Retry(%v) = %v, want %v", c.err, got, c.want)
		}
	}
	if !compass.Rejected(&compass.Error{Status: 413}) || compass.Rejected(&compass.Error{Status: 500}) {
		t.Error("Rejected")
	}
}

func TestBackgroundLineGivesUpWithItsContext(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-release
		_, _ = w.Write([]byte(`{"model":"e5","dims":1,"vectors":[[1]]}`))
	}))
	defer srv.Close()
	defer close(release)
	c := compass.NewClient(srv.URL, "")
	go func() { _, _ = c.EmbedText(context.Background(), compass.Later, "passage", []string{"first"}) }()
	time.Sleep(50 * time.Millisecond) // the first call holds the line
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := c.EmbedText(ctx, compass.Later, "passage", []string{"second"})
	if err == nil || time.Since(start) > time.Second {
		t.Fatalf("waited %v for the line, err %v", time.Since(start), err)
	}
}

func TestReadyWhenAModelFinishesLoading(t *testing.T) {
	w := newWorld(t, true)
	ready := make(chan struct{}, 4)
	w.svc.Ready = func() { ready <- struct{}{} }
	expect := func(want bool, when string) {
		t.Helper()
		select {
		case <-ready:
			if !want {
				t.Fatalf("Ready called %s", when)
			}
		case <-time.After(200 * time.Millisecond):
			if want {
				t.Fatalf("Ready not called %s", when)
			}
		}
	}
	_ = w.svc.Refresh(context.Background())
	expect(false, "when nothing changed")
	w.fake.caps["faces"] = false
	w.fake.caps["loading"] = []map[string]any{{"name": "faces", "stage": "load"}}
	_ = w.svc.Refresh(context.Background())
	expect(true, "when faces went away")
	w.fake.caps["faces"] = true
	w.fake.caps["loading"] = []map[string]any{}
	_ = w.svc.Refresh(context.Background())
	expect(true, "when faces finished loading")
}

func TestSavedTokenGoesOnlyToTheSavedAddress(t *testing.T) {
	w := newWorld(t, false)
	var mu sync.Mutex
	var seen []string
	other := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Header.Get("Authorization"))
		mu.Unlock()
		rw.WriteHeader(http.StatusUnauthorized)
	}))
	defer other.Close()
	if code, out := w.call("PUT", "/api/compass/settings", w.owner, `{"url":"`+w.fake.srv.URL+`","token":"tok"}`); code != 200 || out["tokenSet"] != true {
		t.Fatalf("save: %d %v", code, out)
	}
	if _, out := w.call("POST", "/api/compass/test", w.owner, `{"url":"`+w.fake.srv.URL+`"}`); out["ok"] != true {
		t.Fatalf("the saved address with the saved token: %v", out)
	}
	w.call("POST", "/api/compass/test", w.owner, `{"url":"`+other.URL+`"}`)
	_, out := w.call("PUT", "/api/compass/settings", w.owner, `{"url":"`+other.URL+`"}`)
	if out["tokenSet"] != false {
		t.Fatalf("a new address kept the old token: %v", out)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(seen) == 0 {
		t.Fatal("the other address was not tried")
	}
	for _, auth := range seen {
		if auth != "" {
			t.Fatalf("the saved token went to another address: %q", auth)
		}
	}
}

func TestPicturesDoNotWaitForPeopleOnAPhotoItGaveUpOn(t *testing.T) {
	w := newWorld(t, true)
	if _, err := w.s.App.DB().NewQuery(`INSERT INTO face_settings (workspace, enabled) VALUES ({:ws}, 1)`).Bind(dbx.Params{"ws": w.ws.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	waiting := w.item("IMG_1.jpg", "file", "image/jpeg", "", []byte("BEACH-1"))
	gaveUp := w.item("IMG_2.jpg", "file", "image/jpeg", "", []byte("BEACH-2"))
	var version string
	_ = w.s.App.DB().NewQuery(`SELECT currentVersion FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": gaveUp}).Row(&version)
	if err := compass.RecordFailure(w.s.App, w.ws.Id, gaveUp, compass.TaskFaces, version, "", &compass.Error{Status: 422}); err != nil {
		t.Fatal(err)
	}
	w.run()
	var got []string
	_ = w.s.App.DB().NewQuery(`SELECT item FROM ai_done WHERE space = 'image'`).Column(&got)
	if len(got) != 1 || got[0] != gaveUp {
		t.Fatalf("embedded %v; want only %s (People still has %s to do, and brings its vector)", got, gaveUp, waiting)
	}
}
