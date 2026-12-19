// @file routes.go
// @description The People endpoints (contract in docs/api/people.md): registration, the membership and "People is on" checks every handler starts with, and the JSON shapes of people and faces, whose image addresses carry a short-lived token so an <img> needs no header.
// Used by: internal/server (RegisterRoutes), routes_people.go, routes_faces.go, routes_settings.go.
package faces

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/workspaces"
)

// RegisterRoutes binds the endpoints.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/people/settings", s.getSettings).Bind(auth)
	r.PATCH("/api/people/settings", s.patchSettings).Bind(auth)
	r.POST("/api/people/analyse-now", s.analyseNow).Bind(auth)
	r.POST("/api/people/notice", s.dismissNotice).Bind(auth)
	r.GET("/api/people/review", s.review).Bind(auth)
	r.POST("/api/people/merge", s.merge).Bind(auth)
	r.POST("/api/people/hide", s.hideMany).Bind(auth)
	r.GET("/api/people", s.listPeople).Bind(auth)
	r.GET("/api/people/{id}", s.getPerson).Bind(auth)
	r.PATCH("/api/people/{id}", s.patchPerson).Bind(auth)
	r.DELETE("/api/people/{id}", s.deletePerson).Bind(auth)
	r.GET("/api/faces", s.listFaces).Bind(auth)
	r.POST("/api/faces", s.createFace).Bind(auth)
	r.PATCH("/api/faces/{id}", s.patchFace).Bind(auth)
	r.DELETE("/api/faces/{id}", s.deleteFace).Bind(auth)
	// The crop authenticates with the token of its address or the request's sign-in, so it has no RequireAuth.
	r.GET("/api/faces/{id}/thumb", s.faceThumb)
}

// errOff is the answer of every endpoint but the settings while People is off.
var errOff = router.NewApiError(http.StatusConflict, "People is off in this workspace", nil)

// member checks membership and that People is on; it returns the workspace.
func (s *Service) member(e *core.RequestEvent) (string, error) {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return "", err
	}
	set, err := LoadSettings(e.App, ws)
	if err != nil {
		return "", err
	}
	if !set.Enabled || set.Purging {
		return "", errOff
	}
	return ws, nil
}

// tokenHorizon makes every token minted in the same hour identical, so face images stay in the browser cache.
func tokenHorizon(now time.Time) time.Time { return now.Truncate(time.Hour).Add(2 * time.Hour) }

// thumbSubject is what a face token is minted for: blob tokens name a SHA-256, so the face's is the hash of "face:<id>".
func thumbSubject(faceID string) string {
	sum := sha256.Sum256([]byte("face:" + faceID))
	return hex.EncodeToString(sum[:])
}

// thumbURL is the address of a face crop for the caller.
func (s *Service) thumbURL(e *core.RequestEvent, workspace, faceID string) string {
	if faceID == "" {
		return ""
	}
	tok, err := blobs.MintToken(e.App, e.Auth.Id, thumbSubject(faceID), tokenHorizon(s.Now()))
	if err != nil {
		return ""
	}
	return fmt.Sprintf("/api/faces/%s/thumb?workspace=%s&t=%s", url.PathEscape(faceID), url.QueryEscape(workspace), url.QueryEscape(tok))
}

// PersonJSON is a person as the API shows it.
type PersonJSON struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Hidden    bool   `json:"hidden"`
	FaceCount int    `json:"faceCount"`
	CoverFace string `json:"coverFace"`
	Cover     string `json:"cover"`
}

func (s *Service) personJSON(e *core.RequestEvent, p personRow) PersonJSON {
	return PersonJSON{ID: p.ID, Name: p.Name, Hidden: p.Hidden, FaceCount: max(p.FaceCount, 0), CoverFace: p.CoverFace, Cover: s.thumbURL(e, p.Workspace, p.CoverFace)}
}

// Box is a face box in fractions of the upright photo.
type Box struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Suggestion is an uncertain match waiting for review.
type Suggestion struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Score float64 `json:"score"`
}

// FaceJSON is a face as the API shows it.
type FaceJSON struct {
	ID         string      `json:"id"`
	Item       string      `json:"item"`
	Box        Box         `json:"box"`
	Person     string      `json:"person"`
	PersonName string      `json:"personName"`
	AssignedBy string      `json:"assignedBy"`
	Suggested  *Suggestion `json:"suggested,omitempty"`
	Manual     bool        `json:"manual"`
	Thumb      string      `json:"thumb"`
}

// faceJSON shapes a face; names maps person ids to names (filled on demand).
func (s *Service) faceJSON(e *core.RequestEvent, f faceRow, names map[string]string) FaceJSON {
	name := func(id string) string {
		if id == "" {
			return ""
		}
		if n, ok := names[id]; ok {
			return n
		}
		p, err := getPerson(e.App, f.Workspace, id)
		if err != nil {
			names[id] = ""
			return ""
		}
		names[id] = p.Name
		return p.Name
	}
	out := FaceJSON{ID: f.ID, Item: f.Item, Box: Box{f.X, f.Y, f.W, f.H}, Person: f.Person, PersonName: name(f.Person),
		AssignedBy: f.AssignedBy, Manual: f.Manual, Thumb: s.thumbURL(e, f.Workspace, f.ID)}
	if f.Suggested != "" && f.Person == "" {
		out.Suggested = &Suggestion{ID: f.Suggested, Name: name(f.Suggested), Score: f.SuggestScore}
	}
	return out
}
