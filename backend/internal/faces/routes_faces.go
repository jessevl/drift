// @file routes_faces.go
// @description The face endpoints: the faces of one photo, "Tag someone" (a box drawn by hand), the answers (this person, nobody, a name, not this person, skip), deleting a hand-drawn box, and the face crop cut from the 768 px variant with an immutable cache.
// Used by: routes.go (registration).
package faces

import (
	"bytes"
	"database/sql"
	"errors"
	"image"
	"image/jpeg"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	xdraw "golang.org/x/image/draw"

	"drift/internal/blobs"
	"drift/internal/workspaces"
)

func (s *Service) listFaces(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	if e.Request.URL.Query().Get("unassigned") == "1" {
		return s.listUnassigned(e, ws)
	}
	rows, err := facesOfItem(e.App, ws, e.Request.URL.Query().Get("item"))
	if err != nil {
		return err
	}
	names := map[string]string{}
	out := make([]FaceJSON, 0, len(rows))
	for _, f := range rows {
		out = append(out, s.faceJSON(e, f, names))
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{"faces": out})
}

func validBox(b Box) bool {
	return b.X >= 0 && b.Y >= 0 && b.W >= 0.01 && b.H >= 0.01 && b.X+b.W <= 1.0001 && b.Y+b.H <= 1.0001
}

func (s *Service) createFace(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	var in struct {
		Item   string `json:"item"`
		Box    Box    `json:"box"`
		Person string `json:"person"`
		Name   string `json:"name"`
	}
	if err := e.BindBody(&in); err != nil || !validBox(in.Box) {
		return router.NewBadRequestError("Send an item and a box inside the photo", err)
	}
	var mime string
	err = e.App.DB().NewQuery(`SELECT mime FROM items WHERE id = {:id} AND workspace = {:ws} AND type = 'file' AND deleted = ''`).
		Bind(dbx.Params{"id": in.Item, "ws": ws}).Row(&mime)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !strings.HasPrefix(mime, "image/")) {
		return router.NewNotFoundError("Photo not found", nil)
	}
	if err != nil {
		return err
	}
	row := faceRow{ID: core.GenerateDefaultRandomId(), Workspace: ws, Item: in.Item, X: in.Box.X, Y: in.Box.Y, W: in.Box.W, H: in.Box.H, Manual: true}
	err = e.App.RunInTransaction(func(tx core.App) error {
		person := in.Person
		if person != "" {
			if _, err := getPerson(tx, ws, person); err != nil {
				return router.NewBadRequestError("Unknown person", nil)
			}
		} else if in.Name != "" {
			name, err := cleanName(in.Name)
			if err != nil {
				return err
			}
			if person, err = personFor(tx, ws, name, s.Now()); err != nil {
				return err
			}
		}
		if _, err := tx.DB().NewQuery(`INSERT INTO faces (id, workspace, item, x, y, w, h, manual, created) VALUES ({:id}, {:ws}, {:item}, {:x}, {:y}, {:w}, {:h}, 1, {:now})`).
			Bind(dbx.Params{"id": row.ID, "ws": ws, "item": in.Item, "x": row.X, "y": row.Y, "w": row.W, "h": row.H, "now": stamp(s.Now())}).Execute(); err != nil {
			return err
		}
		return assign(tx, row, person, ByUser)
	})
	if err != nil {
		return err
	}
	s.changed(ws)
	s.learnSoon(ws)
	f, err := getFace(e.App, ws, row.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusCreated, s.faceJSON(e, f, map[string]string{}))
}

func (s *Service) patchFace(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	f, err := getFace(e.App, ws, e.Request.PathValue("id"))
	if err != nil {
		return router.NewNotFoundError("Face not found", nil)
	}
	var in struct {
		Person *string `json:"person"`
		Name   *string `json:"name"`
		Reject string  `json:"reject"`
		Skip   bool    `json:"skip"`
		// Hide files the face under a hidden, unnamed person ("Not a face"): off every list, back under Show hidden people.
		Hide bool `json:"hide"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	err = e.App.RunInTransaction(func(tx core.App) error {
		switch {
		case in.Skip:
			_, err := tx.DB().NewQuery(`UPDATE faces SET skipped = {:now} WHERE id = {:id}`).Bind(dbx.Params{"now": stamp(s.Now()), "id": f.ID}).Execute()
			return err
		case in.Hide:
			bucket, err := hiddenBucket(tx, ws, s.Now())
			if err != nil {
				return err
			}
			return assign(tx, f, bucket, ByUser)
		case in.Reject != "":
			return reject(tx, f, in.Reject)
		case in.Name != nil:
			name, err := cleanName(*in.Name)
			if err != nil {
				return err
			}
			person, err := personFor(tx, ws, name, s.Now())
			if err != nil {
				return err
			}
			return assign(tx, f, person, ByUser)
		case in.Person != nil:
			if *in.Person != "" {
				if _, err := getPerson(tx, ws, *in.Person); err != nil {
					return router.NewBadRequestError("Unknown person", nil)
				}
			}
			if *in.Person == "" && f.Person != "" {
				if err := reject(tx, f, f.Person); err != nil { // "nobody I name" also means "not who it was"
					return err
				}
				f.Person, f.AssignedBy = "", ""
			}
			return assign(tx, f, *in.Person, ByUser)
		}
		return router.NewBadRequestError("Send person, name, reject, skip or hide", nil)
	})
	if err != nil {
		return err
	}
	s.changed(ws)
	if in.Name != nil || (in.Person != nil && *in.Person != "") {
		s.learnSoon(ws) // a new answer moves a person's centre: look for their other faces
	}
	f, err = getFace(e.App, ws, f.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, s.faceJSON(e, f, map[string]string{}))
}

func (s *Service) deleteFace(e *core.RequestEvent) error {
	ws, err := s.member(e)
	if err != nil {
		return err
	}
	f, err := getFace(e.App, ws, e.Request.PathValue("id"))
	if err != nil {
		return router.NewNotFoundError("Face not found", nil)
	}
	if !f.Manual {
		return router.NewBadRequestError("Only a box drawn by hand can be deleted", nil)
	}
	err = e.App.RunInTransaction(func(tx core.App) error {
		if err := assign(tx, f, "", ""); err != nil {
			return err
		}
		_, err := tx.DB().NewQuery(`DELETE FROM faces WHERE id = {:id}`).Bind(dbx.Params{"id": f.ID}).Execute()
		return err
	})
	if err != nil {
		return err
	}
	s.changed(ws)
	return e.NoContent(http.StatusNoContent)
}

// thumbSide is the side of a face crop in pixels: sharp in a 96 px circle on a 2× screen.
const thumbSide = 192

// faceThumb serves the crop. The token names the face and the user it was minted for; the user must still be a member.
func (s *Service) faceThumb(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	ws := e.Request.URL.Query().Get("workspace")
	if tok := e.Request.URL.Query().Get("t"); tok != "" {
		user, subject, err := blobs.VerifyToken(e.App, tok, s.Now())
		if err != nil || subject != thumbSubject(id) {
			return e.UnauthorizedError("Invalid or expired token", nil)
		}
		var n int
		if err := e.App.DB().NewQuery(`SELECT COUNT(*) FROM workspace_members WHERE user = {:u} AND workspace = {:ws}`).
			Bind(dbx.Params{"u": user, "ws": ws}).Row(&n); err != nil || n == 0 {
			return e.ForbiddenError("You are not a member of this workspace", nil)
		}
	} else {
		if e.Auth == nil {
			return e.UnauthorizedError("A token or sign-in is required", nil)
		}
		if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
			return err
		}
	}
	f, err := getFace(e.App, ws, id)
	if err != nil {
		return e.NotFoundError("Face not found", nil)
	}
	var p photo
	if err := e.App.DB().NewQuery(`SELECT id, currentVersion, COALESCE(CAST(thumbs AS TEXT), '') AS thumbs, mime FROM items WHERE id = {:id}`).
		Bind(dbx.Params{"id": f.Item}).One(&p); err != nil {
		return e.NotFoundError("Photo not found", nil)
	}
	img, err := s.variant(e.Request.Context(), p)
	if err != nil || img == nil {
		return e.NotFoundError("The photo has no preview yet", nil)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, crop(img, f), &jpeg.Options{Quality: 85}); err != nil {
		return err
	}
	h := e.Response.Header()
	h.Set("Content-Type", "image/jpeg")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	h.Set("X-Content-Type-Options", "nosniff")
	return e.Blob(http.StatusOK, "image/jpeg", buf.Bytes())
}

// crop cuts a square around the face with a margin, scaled to thumbSide.
func crop(img image.Image, f faceRow) image.Image {
	b := img.Bounds()
	w, h := float64(b.Dx()), float64(b.Dy())
	cx, cy := (f.X+f.W/2)*w, (f.Y+f.H/2)*h
	side := max(f.W*w, f.H*h) * 1.6
	side = min(side, w, h)
	x0 := min(max(cx-side/2, 0), w-side)
	y0 := min(max(cy-side/2, 0), h-side)
	src := image.Rect(b.Min.X+int(x0), b.Min.Y+int(y0), b.Min.X+int(x0+side), b.Min.Y+int(y0+side))
	dst := image.NewRGBA(image.Rect(0, 0, thumbSide, thumbSide))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), img, src, xdraw.Src, nil)
	return dst
}
