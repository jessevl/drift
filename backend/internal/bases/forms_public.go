// @file forms_public.go
// @description What a public form link shows and accepts: the form's texts and the questions a visitor may answer (no member, relation or link questions: those would show the workspace's people, rows or items), each with only the field settings an input needs, and the stricter check of a visitor's answers (known options, bounded text, numbers, dates).
// Used by: internal/sharing (GET /api/public/f/{token} and its submit), forms.go (SubmitForm with Public).
//
// Nothing here reads rows: a public form describes its questions and creates one row per submission, and the answer to a
// submission carries no row data.
package bases

import (
	"encoding/json"
	"math"
	"net/http"
	"regexp"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// maxPublicText bounds one text answer of a public form, in characters.
const maxPublicText = 10_000

// maxPublicFiles bounds the files of one attachment answer of a public form.
const maxPublicFiles = 10

var publicDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$`)

// publicAskable reports whether a public form may ask the field: a value a visitor can type or pick without seeing
// anything of the workspace.
func publicAskable(f FieldDef) bool {
	if f.ReadOnly {
		return false
	}
	switch f.Type {
	case TypeText, TypeLongText, TypeNumber, TypeCheckbox, TypeSelect, TypeMultiSelect, TypeStatus, TypeDate, TypeRating,
		TypeProgress, TypeURL, TypeEmail, TypePhone, TypeAttachment:
		return true
	}
	return false
}

// checkPublicAnswer refuses a visitor's answer the field cannot hold: an unknown option, an overlong text, a number
// that is not finite, a malformed date, too many files.
func checkPublicAnswer(f FieldDef, v json.RawMessage) error {
	bad := func(what string) error { return opError(f.Name + ": " + what) }
	if err := checkCell(f, v); err != nil {
		return opError(err.Error())
	}
	switch f.Type {
	case TypeText, TypeLongText, TypeURL, TypeEmail, TypePhone:
		var s string
		_ = json.Unmarshal(v, &s)
		if utf8.RuneCountInString(s) > maxPublicText {
			return bad("the answer is too long")
		}
	case TypeNumber, TypeRating, TypeProgress:
		var n float64
		_ = json.Unmarshal(v, &n)
		if math.IsInf(n, 0) || math.IsNaN(n) {
			return bad("expects a number")
		}
	case TypeSelect, TypeStatus, TypeMultiSelect:
		known := map[string]bool{}
		for _, o := range f.options() {
			known[o.ID] = true
		}
		var ids []string
		if f.Type == TypeMultiSelect {
			_ = json.Unmarshal(v, &ids)
		} else {
			var one string
			_ = json.Unmarshal(v, &one)
			ids = []string{one}
		}
		for _, id := range ids {
			if !known[id] {
				return bad("choose one of the options")
			}
		}
	case TypeDate:
		var s string
		var r struct {
			Start string `json:"start"`
			End   string `json:"end"`
		}
		if json.Unmarshal(v, &s) == nil {
			r.Start = s
		} else {
			_ = json.Unmarshal(v, &r)
		}
		if !publicDate.MatchString(r.Start) || (r.End != "" && !publicDate.MatchString(r.End)) {
			return bad("expects a date")
		}
	case TypeAttachment:
		var files []json.RawMessage
		_ = json.Unmarshal(v, &files)
		if len(files) > maxPublicFiles {
			return bad("too many files")
		}
	}
	return nil
}

// PublicQuestion is a question of a public form with the field settings its input needs.
type PublicQuestion struct {
	ID       string          `json:"id"`
	Name     string          `json:"name"`
	Type     FieldType       `json:"type"`
	Required bool            `json:"required"`
	Help     string          `json:"help,omitempty"`
	Hidden   bool            `json:"hidden,omitempty"`
	Default  json.RawMessage `json:"default,omitempty"`
	ShowIf   json.RawMessage `json:"showIf,omitempty"`
	Options  []Option        `json:"options,omitempty"`
	// Time is set for a date field that keeps a time of day.
	Time bool `json:"time,omitempty"`
}

// PublicForm is what a public form link shows.
type PublicForm struct {
	Title         string           `json:"title"`
	Description   string           `json:"description"`
	SubmitText    string           `json:"submitText"`
	Thanks        string           `json:"thanks"`
	SubmitAnother bool             `json:"submitAnother"`
	MaxFileSize   int64            `json:"maxFileSize"`
	Questions     []PublicQuestion `json:"questions"`
}

// PublicFormOf describes a form view for a public link; a view that is not a form is "not found".
func PublicFormOf(base *Base, viewID string) (*PublicForm, error) {
	view, err := loadForm(base, viewID)
	if err != nil {
		return nil, err
	}
	c := view.Config
	out := &PublicForm{
		Title: c.Title, Description: c.Description, SubmitText: c.SubmitText, Thanks: c.Thanks,
		SubmitAnother: c.SubmitAnother == nil || *c.SubmitAnother, MaxFileSize: view.fileCap(), Questions: []PublicQuestion{},
	}
	if out.Title == "" {
		out.Title = view.Name
	}
	if out.SubmitText == "" {
		out.SubmitText = "Submit"
	}
	for _, q := range c.Fields {
		f, ok := base.Doc.field(q.ID)
		if !ok || !publicAskable(f) {
			continue
		}
		pq := PublicQuestion{ID: f.ID, Name: f.Name, Type: f.Type, Required: q.Required, Help: q.Help, Hidden: q.Hidden}
		if !isNull(q.Default) {
			pq.Default = q.Default
		}
		if q.ShowIf != nil && q.ShowIf.Field != "" {
			pq.ShowIf, _ = json.Marshal(q.ShowIf)
		}
		switch f.Type {
		case TypeSelect, TypeStatus, TypeMultiSelect:
			for _, o := range f.options() {
				pq.Options = append(pq.Options, Option{ID: o.ID, Name: o.Name, Color: o.Color})
			}
		case TypeDate:
			var cfg struct {
				Time bool `json:"time"`
			}
			_ = json.Unmarshal(f.Config, &cfg)
			pq.Time = cfg.Time
		}
		out.Questions = append(out.Questions, pq)
	}
	return out, nil
}

// FormFileCap is the size cap per attached file of a form view, and whether the form asks for files at all.
func FormFileCap(base *Base, viewID string) (int64, bool, error) {
	view, err := loadForm(base, viewID)
	if err != nil {
		return 0, false, err
	}
	for _, q := range view.Config.Fields {
		if f, ok := base.Doc.field(q.ID); ok && f.Type == TypeAttachment && publicAskable(f) {
			return view.fileCap(), true, nil
		}
	}
	return view.fileCap(), false, nil
}

// AsHTTP turns a refused submission into a 400 for callers outside the package; other errors pass through.
func AsHTTP(err error) error {
	if oe, ok := err.(opError); ok {
		return router.NewApiError(http.StatusBadRequest, string(oe), nil)
	}
	return err
}
