// @file unsplash.go
// @description Unsplash for page covers: a search proxy that keeps the access key on the server, and a download endpoint that reports the download to Unsplash and returns the image's bytes.
// Ported from planneer@a73f6b2:backend/routes.go (handleUnsplashSearch, handleSetUnsplashCover)
//
// The client stores the bytes as an inline asset (the
// content-addressed upload queue, which also works offline) and references them as `asset:<sha>` in the page's cover, so
// this endpoint only fetches: it never writes to an item. Every URL it follows is checked against Unsplash's hosts, so it
// cannot be turned into a request forwarder.
// Used by: internal/server (RegisterRoutes). Contract in docs/api/unsplash.md.
package unsplash

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

const (
	maxSearchResponse = 5 << 20
	maxTrackResponse  = 64 << 10
	maxImageBytes     = 10 << 20
	userAgent         = "Drift/1.0 (self-hosted)"
)

// Service talks to Unsplash with one access key. The hosts are fields so tests can point them at a fake.
type Service struct {
	Key string
	// APIBase is the API origin ("https://api.unsplash.com"); download URLs must start with APIBase + "/photos/".
	APIBase string
	// ImagePrefix is what the image URL Unsplash returns must start with.
	ImagePrefix string
	Client      *http.Client
}

// New returns the service for an access key against the real Unsplash.
func New(key string) *Service {
	return &Service{Key: key, APIBase: "https://api.unsplash.com", ImagePrefix: "https://images.unsplash.com/", Client: &http.Client{Timeout: 15 * time.Second}}
}

// RegisterRoutes binds the endpoints when a key is configured; without one they answer 400 so the UI can say why.
func RegisterRoutes(r *router.Router[*core.RequestEvent], s *Service) {
	auth := apis.RequireAuth("users")
	r.GET("/api/unsplash/search", s.search).Bind(auth)
	r.POST("/api/unsplash/download", s.download).Bind(auth)
}

func (s *Service) configured(e *core.RequestEvent) error {
	if s.Key == "" {
		return e.BadRequestError("Unsplash is not configured on this server", nil)
	}
	return nil
}

func (s *Service) get(rawURL string) (*http.Response, error) {
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Client-ID "+s.Key)
	req.Header.Set("User-Agent", userAgent)
	return s.Client.Do(req)
}

// search forwards a photo search. Page, page size and orientation are clamped so a client cannot burn the key's rate limit.
func (s *Service) search(e *core.RequestEvent) error {
	if err := s.configured(e); err != nil {
		return err
	}
	q := e.Request.URL.Query()
	query := strings.TrimSpace(q.Get("query"))
	if query == "" || len(query) > 200 {
		return e.BadRequestError("Search query is required (max 200 characters)", nil)
	}
	perPage, page := q.Get("per_page"), q.Get("page")
	if n, err := strconv.Atoi(perPage); err != nil || n < 1 || n > 30 {
		perPage = "12"
	}
	if n, err := strconv.Atoi(page); err != nil || n < 1 || n > 100 {
		page = "1"
	}
	orientation := q.Get("orientation")
	switch orientation {
	case "landscape", "portrait", "squarish":
	default:
		orientation = "landscape"
	}

	resp, err := s.get(fmt.Sprintf("%s/search/photos?query=%s&page=%s&per_page=%s&orientation=%s", s.APIBase, url.QueryEscape(query), page, perPage, orientation))
	if err != nil {
		return e.InternalServerError("Could not reach Unsplash", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxSearchResponse))
	if err != nil {
		return e.InternalServerError("Could not read the Unsplash response", err)
	}
	return e.Blob(resp.StatusCode, "application/json", body)
}

// download reports the download to Unsplash (their guidelines require it), fetches the image and returns its bytes.
func (s *Service) download(e *core.RequestEvent) error {
	if err := s.configured(e); err != nil {
		return err
	}
	var body struct {
		DownloadURL string `json:"downloadUrl"`
	}
	if err := e.BindBody(&body); err != nil || !strings.HasPrefix(body.DownloadURL, s.APIBase+"/photos/") {
		return e.BadRequestError("Invalid Unsplash download URL", nil)
	}

	track, err := s.get(body.DownloadURL)
	if err != nil {
		log.Printf("[unsplash] tracking request failed: %v", err)
		return e.InternalServerError("Could not reach Unsplash", err)
	}
	defer track.Body.Close()
	if track.StatusCode != http.StatusOK {
		return e.InternalServerError(fmt.Sprintf("Unsplash answered %d", track.StatusCode), nil)
	}
	var tracked struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(io.LimitReader(track.Body, maxTrackResponse)).Decode(&tracked); err != nil {
		return e.InternalServerError("Could not read the Unsplash response", err)
	}
	if !strings.HasPrefix(tracked.URL, s.ImagePrefix) {
		return e.InternalServerError("Unsplash returned an unexpected image address", nil)
	}

	img, err := s.get(tracked.URL)
	if err != nil {
		return e.InternalServerError("Could not download the image", err)
	}
	defer img.Body.Close()
	if img.StatusCode != http.StatusOK {
		return e.InternalServerError(fmt.Sprintf("The image download answered %d", img.StatusCode), nil)
	}
	data, err := io.ReadAll(io.LimitReader(img.Body, maxImageBytes+1))
	if err != nil {
		return e.InternalServerError("Could not read the image", err)
	}
	if len(data) > maxImageBytes {
		return e.BadRequestError("The image is too large (max 10 MB)", nil)
	}
	// The bytes decide, not the header.
	kind := http.DetectContentType(data)
	if !strings.HasPrefix(kind, "image/") {
		return e.BadRequestError("The download is not an image", nil)
	}
	return e.Blob(http.StatusOK, kind, data)
}
