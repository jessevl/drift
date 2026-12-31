// @file known.go
// @description POST /api/uploads/known: which of the files a client is about to send are in the folder already, so sending a library again costs no upload. A photo found this way takes the date it lacked (dates.go).
// Used by: routes.go. Contract: docs/api/uploads.md.
//
// It takes two steps, because reading every file to hash it would cost more than it saves: the name and size sort out
// nearly everything, and only a file that matches both is asked for its hash.
package uploads

import (
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/extract"
	"drift/internal/items"
	"drift/internal/namekey"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// MaxKnownFiles is how many files one request may ask about.
const MaxKnownFiles = 500

// largeSame is the size from which a photo or video with the same folder, name and exact size counts as the same file:
// a browser cannot hash it without loading it whole.
const largeSame = 256 << 20

type knownBody struct {
	Workspace string      `json:"workspace"`
	Parent    string      `json:"parent"`
	Files     []knownFile `json:"files"`
}

type knownFile struct {
	Name     string `json:"name"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"`
	SHA256   string `json:"sha256"`
}

// KnownState is what the folder holds under a file's name.
type KnownState string

const (
	KnownNew   KnownState = "new"   // nothing
	KnownTaken KnownState = "taken" // another file or item
	KnownMaybe KnownState = "maybe" // a file of the same size: send its hash to know
	KnownSame  KnownState = "same"  // this very file
)

// KnownResult answers for one file, in the order they were asked.
type KnownResult struct {
	State KnownState `json:"state"`
	Item  string     `json:"item,omitempty"`
	Name  string     `json:"name,omitempty"`
}

func (s *Server) known(e *core.RequestEvent) error {
	var body knownBody
	if err := e.BindBody(&body); err != nil || len(body.Files) == 0 || len(body.Files) > MaxKnownFiles {
		return e.BadRequestError("Send {\"workspace\", \"parent\", \"files\": [{\"name\", \"size\"}]} with 1 to 500 files", nil)
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	parent, err := items.ResolveParent(e.App, body.Workspace, body.Parent)
	if err != nil {
		return err
	}
	results, err := s.svc.Known(body.Workspace, parent, body.Files, time.Now())
	if err != nil {
		return e.InternalServerError("Could not look up the files", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"files": results})
}

// Known looks the files up in one folder.
func (s *Service) Known(workspace, parent string, files []knownFile, now time.Time) ([]KnownResult, error) {
	keys := make([]any, 0, len(files))
	keyOf := make([]string, len(files))
	for i, f := range files {
		guess := guessName(f.Name)
		name, err := types.NormalizeName(types.FromName(guess), guess)
		if err != nil {
			continue // the upload itself will say what is wrong with the name
		}
		keyOf[i] = namekey.Key(name)
		keys = append(keys, keyOf[i])
	}
	var rows []struct {
		ID   string `db:"id"`
		Key  string `db:"nameKey"`
		Name string `db:"name"`
		Type string `db:"type"`
		Mime string `db:"mime"`
		Size int64  `db:"size"`
		SHA  string `db:"sha"`
	}
	if len(keys) > 0 {
		err := s.App.DB().Select("i.id", "i.nameKey", "i.name", "i.type", "COALESCE(i.mime, '') AS mime", "i.size", "COALESCE(b.sha256, '') AS sha").
			From("items i").
			LeftJoin("file_versions v", dbx.NewExp("v.id = i.currentVersion")).
			LeftJoin("blobs b", dbx.NewExp("b.id = v.blob")).
			Where(dbx.HashExp{"i.workspace": workspace, "i.parent": parent, "i.deleted": "", "i.nameKey": keys}).
			All(&rows)
		if err != nil {
			return nil, err
		}
	}
	have := make(map[string]int, len(rows))
	for i, r := range rows {
		have[r.Key] = i
	}
	out := make([]KnownResult, len(files))
	for i, f := range files {
		at, ok := have[keyOf[i]]
		if !ok || keyOf[i] == "" {
			out[i] = KnownResult{State: KnownNew}
			continue
		}
		r := rows[at]
		out[i] = KnownResult{State: KnownTaken, Item: r.ID, Name: r.Name}
		if r.Type != types.TypeFile || r.Size != f.Size {
			continue
		}
		media := strings.HasPrefix(r.Mime, "image/") || strings.HasPrefix(r.Mime, "video/")
		switch {
		case f.SHA256 == "" && !(media && f.Size >= largeSame):
			out[i].State = KnownMaybe
			continue
		case f.SHA256 != "" && !strings.EqualFold(f.SHA256, r.SHA):
			continue
		}
		out[i].State = KnownSame
		if err := s.adoptDate(workspace, parent, r.ID, extract.StartDate(r.Name, clampModified(f.Modified, now))); err != nil {
			return nil, err
		}
	}
	return out, nil
}
