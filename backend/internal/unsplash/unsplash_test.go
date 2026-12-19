// @file unsplash_test.go
// @description Tests the Unsplash endpoints against a fake Unsplash: access, parameter clamping, the URL checks that stop request forwarding, and the image checks.
package unsplash_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/testutil"
	"drift/internal/unsplash"
)

// 1x1 PNG.
const png = "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xcf\xc0\xf0\x1f\x00\x05\x00\x01\xff\xa5\xf6E@\x00\x00\x00\x00IEND\xaeB`\x82"

type fake struct {
	srv       *httptest.Server
	lastQuery string
	imageBody string
	imageType string
	tracked   int
}

func newFake(t *testing.T) *fake {
	f := &fake{imageBody: png, imageType: "image/png"}
	mux := http.NewServeMux()
	mux.HandleFunc("/search/photos", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Client-ID secret" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		f.lastQuery = r.URL.RawQuery
		_, _ = w.Write([]byte(`{"results":[]}`))
	})
	mux.HandleFunc("/photos/abc/download", func(w http.ResponseWriter, r *http.Request) {
		f.tracked++
		_, _ = w.Write([]byte(`{"url":"` + f.srv.URL + `/img/abc.jpg"}`))
	})
	mux.HandleFunc("/photos/evil/download", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"url":"http://169.254.169.254/latest"}`))
	})
	mux.HandleFunc("/img/abc.jpg", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", f.imageType)
		_, _ = w.Write([]byte(f.imageBody))
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func setup(t *testing.T, key string) (*testutil.Server, *fake, string) {
	f := newFake(t)
	svc := unsplash.New(key)
	svc.APIBase = f.srv.URL
	svc.ImagePrefix = f.srv.URL + "/img/"
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			unsplash.RegisterRoutes(se.Router, svc)
			return se.Next()
		})
	})
	user := testutil.CreateUser(t, s.App, "u@example.com")
	return s, f, testutil.Token(t, user)
}

func call(s *testutil.Server, method, url, token, body string) (int, string, string) {
	rec := s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	return rec.Code, rec.Body.String(), rec.Header().Get("Content-Type")
}

func TestSearchNeedsSignInAndAKey(t *testing.T) {
	s, _, token := setup(t, "secret")
	if code, _, _ := call(s, "GET", "/api/unsplash/search?query=sea", "", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous search = %d", code)
	}
	s2, _, token2 := setup(t, "")
	if code, _, _ := call(s2, "GET", "/api/unsplash/search?query=sea", token2, ""); code != http.StatusBadRequest {
		t.Errorf("search without a key = %d", code)
	}
	if code, _, _ := call(s, "GET", "/api/unsplash/search?query=", token, ""); code != http.StatusBadRequest {
		t.Errorf("empty query = %d", code)
	}
}

func TestSearchClampsItsParameters(t *testing.T) {
	s, f, token := setup(t, "secret")
	code, body, _ := call(s, "GET", "/api/unsplash/search?query=sea&per_page=500&page=-3&orientation=weird", token, "")
	if code != http.StatusOK || !strings.Contains(body, "results") {
		t.Fatalf("search = %d %s", code, body)
	}
	for _, want := range []string{"per_page=12", "page=1", "orientation=landscape", "query=sea"} {
		if !strings.Contains(f.lastQuery, want) {
			t.Errorf("upstream query %q lacks %q", f.lastQuery, want)
		}
	}
}

func TestDownloadReportsTheDownloadAndReturnsTheImage(t *testing.T) {
	s, f, token := setup(t, "secret")
	code, body, kind := call(s, "POST", "/api/unsplash/download", token, `{"downloadUrl":"`+f.srv.URL+`/photos/abc/download"}`)
	if code != http.StatusOK || kind != "image/png" || body != png {
		t.Fatalf("download = %d %q (%d bytes)", code, kind, len(body))
	}
	if f.tracked != 1 {
		t.Errorf("the download was reported %d times", f.tracked)
	}
}

func TestDownloadRefusesAddressesThatAreNotUnsplashes(t *testing.T) {
	s, f, token := setup(t, "secret")
	for _, url := range []string{"http://169.254.169.254/photos/x", "https://example.com/photos/abc/download", f.srv.URL + "/other"} {
		if code, _, _ := call(s, "POST", "/api/unsplash/download", token, `{"downloadUrl":"`+url+`"}`); code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", url, code)
		}
	}
	// An image address that Unsplash returns but that is not its own is not followed.
	if code, _, _ := call(s, "POST", "/api/unsplash/download", token, `{"downloadUrl":"`+f.srv.URL+`/photos/evil/download"}`); code != http.StatusInternalServerError {
		t.Errorf("a foreign image address = %d, want 500", code)
	}
}

func TestDownloadRefusesWhatIsNotAnImage(t *testing.T) {
	s, f, token := setup(t, "secret")
	f.imageBody, f.imageType = "<html>not an image</html>", "image/jpeg"
	if code, _, _ := call(s, "POST", "/api/unsplash/download", token, `{"downloadUrl":"`+f.srv.URL+`/photos/abc/download"}`); code != http.StatusBadRequest {
		t.Errorf("html served as an image = %d, want 400", code)
	}
}
