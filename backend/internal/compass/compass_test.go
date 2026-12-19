// @file compass_test.go
// @description Tests Compass in Drift against a fake Compass (httptest): features follow the capabilities and the owner's switches, the settings are the server owner's and locked by the environment, the background run reads documents (text, or the first page as a picture), photos and text into Drift's own tables, search by meaning and by picture, the remembered picture matches, the streamed rewrite, and the purge of an item's rows. Nothing here needs a model.
package compass_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/compass"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

// fake is a Compass that answers from keywords: text about bills lies on axis 0, recipes on axis 1, anything else on axis 3;
// a picture is a beach (axis 2) when its bytes start with "BEACH", else axis 3.
type fake struct {
	mu      sync.Mutex
	srv     *httptest.Server
	caps    map[string]any
	calls   map[string]int
	prios   []string
	failing bool
	// answer, when set, may answer a call itself (a status and a body) instead of the keywords; 0 lets the keywords answer.
	answer func(path string, body map[string]any) (int, string)
}

func axis(i int) []float32 {
	v := make([]float32, 4)
	v[i] = 1
	return v
}

func textAxis(s string) []float32 {
	s = strings.ToLower(s)
	switch {
	case strings.Contains(s, "bill") || strings.Contains(s, "invoice") || strings.Contains(s, "energy"):
		return axis(0)
	case strings.Contains(s, "recipe") || strings.Contains(s, "pancake") || strings.Contains(s, "cook"):
		return axis(1)
	case strings.Contains(s, "beach") || strings.Contains(s, "sea"):
		return axis(2)
	}
	return axis(3)
}

func f32s(v []float32) string {
	b := make([]byte, 4*len(v))
	for i, f := range v {
		binary.LittleEndian.PutUint32(b[4*i:], math.Float32bits(f))
	}
	return base64.StdEncoding.EncodeToString(b)
}

func newFake(t *testing.T) *fake {
	f := &fake{calls: map[string]int{}, caps: map[string]any{
		"version": "0.1.0", "device": "cpu",
		"models": map[string]string{"text": "Qwen3.5-4B", "embed_text": "e5", "embed_image": "siglip", "faces": "YuNet+SFace"},
		"tasks":  []string{"rewrite", "summary", "translate", "continue", "reshape"}, "vision": true,
		"embed": map[string]any{"text": map[string]int{"dims": 4}, "image": map[string]int{"dims": 4}}, "faces": true,
	}}
	f.srv = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fake) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.calls[r.URL.Path]++
	f.prios = append(f.prios, r.Header.Get("X-Priority"))
	failing := f.failing
	f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer tok" {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"code":"unauthorized","message":"no"}}`))
		return
	}
	if failing && r.URL.Path != "/v1/capabilities" {
		w.Header().Set("Retry-After", "30")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":{"code":"busy","message":"busy"}}`))
		return
	}
	var body map[string]any
	raw, _ := io.ReadAll(r.Body)
	_ = json.Unmarshal(raw, &body)
	write := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	if f.answer != nil {
		if code, out := f.answer(r.URL.Path, body); code != 0 {
			w.WriteHeader(code)
			_, _ = w.Write([]byte(out))
			return
		}
	}
	switch r.URL.Path {
	case "/v1/capabilities":
		write(f.caps)
	case "/v1/text/rewrite":
		// Shorter answers one block per block (the last one dropped when asked, to test the count check); summarize one.
		input, _ := body["input"].(map[string]any)
		blocks := asStrings(input["blocks"])
		out := []string{"Short title", "Short text."}
		if input["mode"] == "summarize" {
			out = []string{"A summary."}
		} else if len(blocks) == 3 {
			out = []string{"One", "Two"}
		}
		done, _ := json.Marshal(map[string]any{"task": "rewrite", "model": "Qwen3.5-4B", "output": map[string]any{"blocks": out}})
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"Short \"}\n\nevent: delta\ndata: {\"text\":\"title\"}\n\n"))
		_, _ = w.Write([]byte("event: done\ndata: " + string(done) + "\n\n"))
	case "/v1/text/translate":
		// One paragraph per paragraph, as Compass's grammar keeps them; "one paragraph" when the text says so, to test the count check.
		input, _ := body["input"].(map[string]any)
		text, _ := input["text"].(string)
		out := "Hallo wereld\n\nTot ziens"
		if strings.Contains(text, "one paragraph") {
			out = "Een alinea"
		}
		done, _ := json.Marshal(map[string]any{"task": "translate", "model": "Qwen3.5-4B", "output": map[string]any{"text": out, "from": "en"}})
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: done\ndata: " + string(done) + "\n\n"))
	case "/v1/text/continue":
		done, _ := json.Marshal(map[string]any{"task": "continue", "model": "Qwen3.5-4B", "output": map[string]any{"text": "Next we pick the tiles."}})
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: done\ndata: " + string(done) + "\n\n"))
	case "/v1/text/reshape":
		// A table answers ragged rows when the text says "ragged", to test the width check.
		input, _ := body["input"].(map[string]any)
		output := map[string]any{"items": []string{"Bosch 899", "AEG 749"}}
		if input["to"] == "table" {
			output = map[string]any{"rows": [][]string{{"Oven", "Price"}, {"Bosch", "899"}}}
			if strings.Contains(fmt.Sprint(input["blocks"]), "ragged") {
				output = map[string]any{"rows": [][]string{{"Oven", "Price"}, {"Bosch"}}}
			}
		}
		done, _ := json.Marshal(map[string]any{"task": "reshape", "model": "Qwen3.5-4B", "output": output})
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: done\ndata: " + string(done) + "\n\n"))
	case "/v1/text/summary":
		done, _ := json.Marshal(map[string]any{"task": "summary", "model": "Qwen3.5-4B", "output": map[string]any{"lang": "en", "dek": "The kitchen starts in January.", "points": []string{"Tiles first.", "Oven included.", "Anna has the cat."}, "topics": []string{"home"}}})
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"The kitchen\"}\n\nevent: done\ndata: " + string(done) + "\n\n"))
	case "/v1/embed":
		var vecs [][]float32
		model := "e5"
		if body["space"] == "image" {
			model = "siglip"
			for _, t := range asStrings(body["texts"]) {
				vecs = append(vecs, textAxis(t))
			}
			for _, img := range asStrings(body["images"]) {
				b, _ := base64.StdEncoding.DecodeString(img)
				if bytes.HasPrefix(b, []byte("BEACH")) {
					vecs = append(vecs, axis(2))
				} else {
					vecs = append(vecs, axis(3))
				}
			}
		} else {
			for _, t := range asStrings(body["texts"]) {
				vecs = append(vecs, textAxis(t))
			}
		}
		write(map[string]any{"model": model, "dims": 4, "vectors": vecs})
	case "/v1/faces":
		emb := make([]float32, 128)
		emb[0] = 1
		out := map[string]any{"model": "YuNet+SFace", "width": 64, "height": 48, "faces": []map[string]any{{
			"box": []float64{0.1, 0.1, 0.3, 0.4}, "landmarks": [][]float64{{0.2, 0.2}, {0.3, 0.2}, {0.25, 0.3}, {0.2, 0.4}, {0.3, 0.4}},
			"score": 0.93, "quality": 0.7, "embedding": f32s(emb),
		}}}
		if r.URL.Query().Get("image_embedding") == "1" {
			out["image_embedding"] = map[string]any{"model": "siglip", "vector": f32s(axis(2))}
		}
		write(out)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func asStrings(v any) []string {
	list, _ := v.([]any)
	out := make([]string, 0, len(list))
	for _, x := range list {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

type world struct {
	t      *testing.T
	s      *testutil.Server
	svc    *compass.Service
	fake   *fake
	ws     *core.Record
	owner  string
	member string
	now    time.Time
	n      int
}

func newWorld(t *testing.T, env bool) *world {
	w := &world{t: t, fake: newFake(t), now: time.Now().Add(time.Hour)}
	w.s = testutil.NewServer(t, func(app *tests.TestApp) {
		m := jobs.New(app, 1)
		envURL, envTok := "", ""
		if env {
			envURL, envTok = w.fake.srv.URL, "tok"
		}
		w.svc = compass.New(app, m, blobs.NewStore(app), envURL, envTok)
		w.svc.Now = func() time.Time { return w.now }
		w.svc.RegisterJobs(m)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			w.svc.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	app := w.s.App
	o := testutil.CreateUser(t, app, "owner@example.com")
	o.Set("owner", true)
	if err := app.Save(o); err != nil {
		t.Fatal(err)
	}
	mem := testutil.CreateUser(t, app, "member@example.com")
	w.ws = testutil.CreateWorkspace(t, app, o, "Home")
	testutil.AddMember(t, app, w.ws, o, "owner")
	testutil.AddMember(t, app, w.ws, mem, "member")
	w.owner, w.member = testutil.Token(t, o), testutil.Token(t, mem)
	w.svc.Reload()
	if env {
		if err := w.svc.Refresh(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	return w
}

func (w *world) call(method, path, token, body string) (int, map[string]any) {
	w.t.Helper()
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	rec := w.s.Do(testutil.Request{Method: method, URL: path + sep + "workspace=" + w.ws.Id, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// item makes an item with text, or a photo whose 768 px variant holds the given bytes.
func (w *world) item(name, itemType, mime, text string, variant []byte) string {
	w.t.Helper()
	app := w.s.App
	w.n++
	it := testutil.CreateItem(w.t, app, w.ws, "", name, itemType)
	thumbs := ""
	if variant != nil {
		sha := fmt.Sprintf("%064x", w.n)
		fs, err := app.NewFilesystem()
		if err != nil {
			w.t.Fatal(err)
		}
		size := "m"
		if mime == "application/pdf" {
			size = "l"
		}
		if err := fs.Upload(variant, blobs.VariantKey(sha, size)); err != nil {
			w.t.Fatal(err)
		}
		fs.Close()
		thumbs = `{"` + size + `":"` + sha + `"}`
	}
	meta := `{}`
	if mime == "application/pdf" {
		meta = `{"pages":1}`
	}
	if _, err := app.DB().NewQuery(`UPDATE items SET mime = {:mime}, docText = {:text}, currentVersion = {:v}, thumbs = NULLIF({:t}, ''), meta = {:meta} WHERE id = {:id}`).
		Bind(dbx.Params{"mime": mime, "text": text, "v": fmt.Sprintf("v%d", w.n), "t": thumbs, "meta": meta, "id": it.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return it.Id
}

func (w *world) run() {
	w.t.Helper()
	if err := w.svc.RunWorkspace(context.Background(), w.ws.Id, true); err != nil {
		w.t.Fatal(err)
	}
}

func TestNoCompassMeansNoFeaturesAndNoErrors(t *testing.T) {
	w := newWorld(t, false)
	code, out := w.call("GET", "/api/compass", w.member, "")
	if code != 200 || len(out["features"].([]any)) != 0 {
		t.Fatalf("features without Compass: %d %v", code, out)
	}
	if code, out := w.call("GET", "/api/compass/search?q=beach&kind=pictures", w.member, ""); code != 200 || len(out["items"].([]any)) != 0 {
		t.Fatalf("search without Compass: %d %v", code, out)
	}
	if code, _ := w.call("POST", "/api/compass/rewrite", w.member, `{"mode":"fix","blocks":["pay the bill"]}`); code != 404 {
		t.Fatalf("rewrite without Compass: %d", code)
	}
	w.item("Scan_0042.pdf", "file", "application/pdf", "Energy bill", nil)
	w.run() // nothing to call: no error
	if got := w.fake.calls["/v1/embed"]; got != 0 {
		t.Fatalf("called Compass %d times", got)
	}
}

func TestSettingsAreTheServerOwnersAndFeaturesFollowCapabilitiesAndSwitches(t *testing.T) {
	w := newWorld(t, false)
	if code, _ := w.call("GET", "/api/compass/settings", w.member, ""); code != 403 {
		t.Fatalf("member read the settings: %d", code)
	}
	if code, _ := w.call("PUT", "/api/compass/settings", w.owner, `{"url":"ftp://x"}`); code != 400 {
		t.Fatalf("bad address accepted: %d", code)
	}
	code, out := w.call("POST", "/api/compass/test", w.owner, `{"url":"`+w.fake.srv.URL+`","token":"wrong"}`)
	if code != 200 || out["ok"] != false {
		t.Fatalf("wrong token tested ok: %v", out)
	}
	code, out = w.call("PUT", "/api/compass/settings", w.owner, `{"url":"`+w.fake.srv.URL+`","token":"tok"}`)
	if code != 200 || out["state"] != "connected" || out["tokenSet"] != true || out["locked"] != false {
		t.Fatalf("save: %d %v", code, out)
	}
	if _, ok := out["token"]; ok {
		t.Fatal("the token is sent back")
	}
	_, out = w.call("GET", "/api/compass", w.member, "")
	if got := fmt.Sprint(out["features"]); got != "[pictures meaning rewrite faces translate keypoints continue reshape]" {
		t.Fatalf("features: %s", got)
	}
	w.call("PUT", "/api/compass/settings", w.owner, `{"off":["rewrite","faces","nonsense"]}`)
	_, out = w.call("GET", "/api/compass", w.member, "")
	if got := fmt.Sprint(out["features"]); got != "[pictures meaning faces]" {
		t.Fatalf("after switching rewrite off: %s", got)
	}
	w.call("PUT", "/api/compass/settings", w.owner, `{"off":[]}`)
	// A Compass without vision or rewrite (one from before rewrite, with tidy): the features it cannot serve are absent.
	w.fake.caps["tasks"] = []string{"tidy", "tasks_from_text"}
	delete(w.fake.caps, "embed")
	_ = w.svc.Refresh(context.Background())
	_, out = w.call("GET", "/api/compass", w.member, "")
	if got := fmt.Sprint(out["features"]); got != "[faces]" {
		t.Fatalf("after capabilities shrank: %s", got)
	}
}

func TestACompassThatIsNotReadyIsPickedUpOnTheNextAsk(t *testing.T) {
	w := newWorld(t, false)
	down := true
	w.fake.answer = func(path string, _ map[string]any) (int, string) {
		if down && path == "/v1/capabilities" {
			return 503, `{"error":{"code":"loading","message":"loading"}}`
		}
		return 0, ""
	}
	w.call("PUT", "/api/compass/settings", w.owner, `{"url":"`+w.fake.srv.URL+`","token":"tok"}`)
	_ = w.svc.Refresh(context.Background())
	_, out := w.call("GET", "/api/compass", w.member, "")
	if len(out["features"].([]any)) != 0 || out["pending"] != true {
		t.Fatalf("while Compass is down: %v", out)
	}
	down = false
	w.now = w.now.Add(compass.RetryEvery + time.Second)
	_, out = w.call("GET", "/api/compass", w.member, "")
	if got := fmt.Sprint(out["features"]); got != "[pictures meaning rewrite faces translate keypoints continue reshape]" || out["pending"] != false {
		t.Fatalf("once Compass is up: %v", out)
	}
}

func TestAnAddressFromTheEnvironmentNeedsNoScheme(t *testing.T) {
	if c := compass.NewClient(" compass:8040/ ", " tok "); c.URL != "http://compass:8040" || c.Token != "tok" {
		t.Fatalf("client: %q %q", c.URL, c.Token)
	}
}

func TestEnvironmentLocksTheAddress(t *testing.T) {
	w := newWorld(t, true)
	code, out := w.call("GET", "/api/compass/settings", w.owner, "")
	if code != 200 || out["locked"] != true || out["url"] != w.fake.srv.URL || out["state"] != "connected" {
		t.Fatalf("settings: %v", out)
	}
	if code, _ := w.call("PUT", "/api/compass/settings", w.owner, `{"url":"http://other:8040"}`); code != 409 {
		t.Fatalf("changing a locked address: %d", code)
	}
	if code, _ := w.call("PUT", "/api/compass/settings", w.owner, `{"off":["meaning"]}`); code != 200 {
		t.Fatalf("switches stay the owner's: %d", code)
	}
}

func TestBusyCompassEndsTheRunAndQueuesItAgain(t *testing.T) {
	w := newWorld(t, true)
	w.item("Scan_0001.pdf", "file", "application/pdf", "Energy bill", nil)
	w.fake.failing = true
	w.run()
	var n int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM jobs WHERE type = 'compass' AND state = 'pending' AND runAfter > datetime('now')`).Row(&n)
	if n != 1 {
		t.Fatalf("%d pending runs, want 1 later", n)
	}
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM ai_vectors`).Row(&n)
	if n != 0 {
		t.Fatal("a busy answer was stored as a vector")
	}
}

func TestAPageStillBeingWrittenIsReadOnceItRests(t *testing.T) {
	w := newWorld(t, true)
	w.now = time.Now()
	w.item("Notes.md", "file", "text/markdown", "the sea", nil)
	if err := w.svc.RunWorkspace(context.Background(), w.ws.Id, false); err != nil {
		t.Fatal(err)
	}
	var n int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM jobs WHERE type = 'compass' AND state = 'pending' AND runAfter > datetime('now')`).Row(&n)
	if n != 1 {
		t.Fatalf("%d pending runs, want one for when the note rests", n)
	}
}

func TestSearchByMeaningAndByPicture(t *testing.T) {
	w := newWorld(t, true)
	// People is off here, so the run embeds the photos itself.
	bill := w.item("November.pdf", "file", "application/pdf", "Vattenfall energy bill, total 142 euro", nil)
	recipe := w.item("Sunday.dpage", "page", "", "Mix flour, eggs and milk for the pancakes", nil)
	other := w.item("Holiday plans.dpage", "page", "", "Trains and hotels", nil)
	beach := w.item("IMG_1.jpg", "file", "image/jpeg", "", []byte("BEACH-webp"))
	w.item("IMG_2.jpg", "file", "image/jpeg", "", []byte("CAKE-webp"))
	w.run()
	_, out := w.call("GET", "/api/compass/search?q=the+sea&kind=meaning", w.member, "")
	if got := ids(out); got != "" {
		t.Fatalf("an unrelated query found %s", got)
	}
	_, out = w.call("GET", "/api/compass/search?q=cooking&kind=meaning", w.member, "")
	if got := ids(out); got != recipe {
		t.Fatalf("cooking found %q, want the recipe", got)
	}
	items := out["items"].([]any)
	if first := items[0].(map[string]any); first["match"] != "meaning" || first["snippet"] == "" || first["name"] != "Sunday.dpage" {
		t.Fatalf("result: %v", first)
	}
	_, out = w.call("GET", "/api/compass/search?q=invoice&kind=meaning", w.member, "")
	if got := ids(out); got != bill {
		t.Fatalf("invoice found %q", got)
	}
	_, out = w.call("GET", "/api/compass/search?q=trains&kind=meaning", w.member, "")
	if got := ids(out); got != other {
		t.Fatalf("trains found %q", got)
	}
	_, out = w.call("GET", "/api/compass/search?q=the+sea&kind=pictures", w.member, "")
	if got := ids(out); got != beach {
		t.Fatalf("the sea found %q", got)
	}
	if got := w.svc.PictureMatches(w.ws.Id, "The  Sea"); len(got) != 1 || got[0] != beach {
		t.Fatalf("remembered matches: %v", got)
	}
	// A trashed item is not found.
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET deleted = '2026-12-01' WHERE id = {:id}`).Bind(dbx.Params{"id": recipe}).Execute(); err != nil {
		t.Fatal(err)
	}
	_, out = w.call("GET", "/api/compass/search?q=cooking&kind=meaning", w.member, "")
	if got := ids(out); got != "" {
		t.Fatalf("trash found %q", got)
	}
	// An edit is embedded again once it rests; an unchanged item is not.
	before := w.fake.calls["/v1/embed"]
	w.run()
	if w.fake.calls["/v1/embed"] != before {
		t.Fatal("unchanged items were embedded again")
	}
}

func ids(out map[string]any) string {
	var got []string
	list, _ := out["items"].([]any)
	for _, x := range list {
		got = append(got, x.(map[string]any)["id"].(string))
	}
	return strings.Join(got, ",")
}

func TestRewriteStreamsOneBlockPerBlock(t *testing.T) {
	w := newWorld(t, true)
	post := func(body string) (int, string) {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/compass/rewrite?workspace=" + w.ws.Id, Token: w.member, Body: body})
		return rec.Code, rec.Body.String()
	}
	code, body := post(`{"mode":"shorter","blocks":["A long title","A long text that goes on."]}`)
	if code != 200 || !strings.Contains(body, "event: delta") || !strings.Contains(body, `event: done`+"\n"+`data: {"blocks":["Short title","Short text."],"model":"Qwen3.5-4B"}`) {
		t.Fatalf("rewrite: %d %q", code, body)
	}
	if w.fake.prios[len(w.fake.prios)-1] != "now" {
		t.Fatal("a person's request was not sent with now")
	}
	if _, body := post(`{"mode":"summarize","blocks":["One","Two","Three"]}`); !strings.Contains(body, `data: {"blocks":["A summary."]`) {
		t.Fatalf("summarize: %q", body)
	}
	// A rewrite that does not give one block per block is no rewrite.
	if _, body := post(`{"mode":"simpler","blocks":["One","Two","Three"]}`); !strings.Contains(body, "event: error") || strings.Contains(body, "event: done") {
		t.Fatalf("wrong count passed: %q", body)
	}
	for _, bad := range []string{`{"mode":"poem","blocks":["x"]}`, `{"mode":"fix","blocks":[]}`, `{"mode":"fix","blocks":[" ",""]}`, `{"mode":"fix","blocks":["` + strings.Repeat("x", 20001) + `"]}`} {
		if code, _ := post(bad); code != 400 {
			t.Fatalf("%.40s: %d", bad, code)
		}
	}
}

func TestFacesBringThePictureVector(t *testing.T) {
	w := newWorld(t, true)
	res, err := w.svc.Client().DetectFaces(context.Background(), compass.Later, []byte("BEACH"), "image/webp", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Faces) != 1 || len(res.Faces[0].Embedding) != 128 || res.Faces[0].Embedding[0] != 1 || res.Faces[0].Landmarks[2][0] != 0.25 {
		t.Fatalf("faces: %+v", res.Faces)
	}
	if res.ImageModel != "siglip" || len(res.ImageVector) != 4 || res.ImageVector[2] != 1 {
		t.Fatalf("image vector: %s %v", res.ImageModel, res.ImageVector)
	}
	id := w.item("IMG_3.jpg", "file", "image/jpeg", "", nil)
	if err := w.svc.StoreImageVector(w.ws.Id, id, "v3", res.ImageModel, res.ImageVector); err != nil {
		t.Fatal(err)
	}
	_, out := w.call("GET", "/api/compass/search?q=beach&kind=pictures", w.member, "")
	if got := ids(out); got != id {
		t.Fatalf("found %q", got)
	}
}

func TestChunksCarryTheNameFirst(t *testing.T) {
	words := strings.Repeat("word ", 300)
	ch := compass.Chunks("Report", words)
	if len(ch) != 3 || !strings.HasPrefix(ch[0], "Report\n") || strings.HasPrefix(ch[1], "Report") {
		t.Fatalf("chunks: %d %q", len(ch), ch[0][:20])
	}
	if got := compass.Chunks("Empty", ""); len(got) != 1 || got[0] != "Empty" {
		t.Fatalf("a name alone: %v", got)
	}
}

// The write route: Translate gives one block per block in the asked language, Key points one sentence and the points; both stream, both ask with
// now, both need the rewrite switch and their Compass task, and bad input is refused before Compass is asked.
func TestWriteTranslatesBlockByBlockAndWritesKeyPoints(t *testing.T) {
	w := newWorld(t, true)
	post := func(body string) (int, string) {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/compass/write?workspace=" + w.ws.Id, Token: w.member, Body: body})
		return rec.Code, rec.Body.String()
	}
	code, body := post(`{"kind":"translate","to":"nl","blocks":["Hello world","Goodbye"]}`)
	if code != 200 || !strings.Contains(body, `event: done`+"\n"+`data: {"blocks":["Hallo wereld","Tot ziens"],"model":"Qwen3.5-4B"}`) {
		t.Fatalf("translate: %d %q", code, body)
	}
	if w.fake.prios[len(w.fake.prios)-1] != "now" {
		t.Fatal("a person's request was not sent with now")
	}
	// A translation that does not keep one paragraph per block is none.
	if _, body := post(`{"kind":"translate","to":"nl","blocks":["one paragraph","and another"]}`); !strings.Contains(body, "event: error") || strings.Contains(body, "event: done") {
		t.Fatalf("wrong count passed: %q", body)
	}
	code, body = post(`{"kind":"keypoints","title":"Kitchen","blocks":["We start in January.","The oven is in the budget."]}`)
	if code != 200 || !strings.Contains(body, "event: delta") || !strings.Contains(body, `data: {"blocks":["The kitchen starts in January.","Tiles first.","Oven included.","Anna has the cat."],"model":"Qwen3.5-4B"}`) {
		t.Fatalf("keypoints: %d %q", code, body)
	}
	for _, bad := range []string{`{"kind":"poem","blocks":["x"]}`, `{"kind":"translate","to":"xx","blocks":["x"]}`, `{"kind":"translate","to":"nl","blocks":["x",""]}`, `{"kind":"keypoints","blocks":[]}`, `{"kind":"keypoints","blocks":["` + strings.Repeat("x", 20001) + `"]}`} {
		if code, _ := post(bad); code != 400 {
			t.Fatalf("%.40s: %d", bad, code)
		}
	}
	// Off with the rewrite switch.
	w.call("PUT", "/api/compass/settings", w.owner, `{"off":["rewrite"]}`)
	if code, _ := post(`{"kind":"keypoints","blocks":["x"]}`); code != 404 {
		t.Fatalf("keypoints with rewrite off: %d", code)
	}
}

// A Compass without the translate task offers Key points but not Translate.
func TestWriteKindsFollowCompassTasks(t *testing.T) {
	w := newWorld(t, true)
	w.fake.caps["tasks"] = []string{"rewrite", "summary"}
	_ = w.svc.Refresh(context.Background())
	_, out := w.call("GET", "/api/compass", w.member, "")
	if got := fmt.Sprint(out["features"]); got != "[pictures meaning rewrite faces keypoints]" {
		t.Fatalf("features: %s", got)
	}
	rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/compass/write?workspace=" + w.ws.Id, Token: w.member, Body: `{"kind":"table","blocks":["x"]}`})
	if rec.Code != 404 {
		t.Fatalf("table without reshape: %d", rec.Code)
	}
}

// Continue writing gives one paragraph; list and to-dos the items; a table its rows (a header and rows as wide as it, or nothing).
func TestWriteContinuesAndReshapes(t *testing.T) {
	w := newWorld(t, true)
	post := func(body string) string {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/compass/write?workspace=" + w.ws.Id, Token: w.member, Body: body})
		return rec.Body.String()
	}
	if body := post(`{"kind":"continue","title":"Kitchen","blocks":["The builder starts on Monday."]}`); !strings.Contains(body, `data: {"blocks":["Next we pick the tiles."],"model":"Qwen3.5-4B"}`) {
		t.Fatalf("continue: %q", body)
	}
	for _, kind := range []string{"list", "todo"} {
		if body := post(`{"kind":"` + kind + `","blocks":["The Bosch is 899, the AEG 749."]}`); !strings.Contains(body, `data: {"blocks":["Bosch 899","AEG 749"],"model":"Qwen3.5-4B"}`) {
			t.Fatalf("%s: %q", kind, body)
		}
	}
	if body := post(`{"kind":"table","blocks":["The Bosch is 899."]}`); !strings.Contains(body, `data: {"blocks":[],"model":"Qwen3.5-4B","rows":[["Oven","Price"],["Bosch","899"]]}`) {
		t.Fatalf("table: %q", body)
	}
	if body := post(`{"kind":"table","blocks":["ragged"]}`); !strings.Contains(body, "event: error") || strings.Contains(body, "event: done") {
		t.Fatalf("ragged table passed: %q", body)
	}
}
