// @file forms.go
// @description Form views: the questions a form asks (required, shown only while another answer matches, hidden ones filled from the link), its file size cap, and the submission check that creates one row. A member submits through POST /api/bases/{id}/forms/{viewId}/submit; a visitor of a public form link goes through the sharing package, which calls SubmitForm with Public set.
// Used by: routes (the member endpoint), internal/sharing (public form links), forms_public.go.
//
// The server re-checks everything the form page checked: an answer to a question the form does not ask is refused, a
// required question that is shown must be answered, a question hidden by its condition takes no answer, and an
// attachment is at most the form's file size. A public submission is stricter (forms_public.go).
package bases

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// DefaultFormFileSize is the cap per attached file of a form that sets none.
const DefaultFormFileSize int64 = 10 << 20

// MaxFormFileSize is the largest cap a form may set (the inline asset limit).
const MaxFormFileSize int64 = 100 << 20

// mimePattern is the shape of a media type a visitor's file may carry.
var mimePattern = regexp.MustCompile(`^[a-z]+/[a-zA-Z0-9.+-]{1,100}$`)

type formQuestion struct {
	ID       string          `json:"id"`
	Required bool            `json:"required"`
	Help     string          `json:"help"`
	Hidden   bool            `json:"hidden"`
	Default  json.RawMessage `json:"default"`
	ShowIf   *struct {
		Field string          `json:"field"`
		Op    string          `json:"op"`
		Value json.RawMessage `json:"value"`
	} `json:"showIf"`
}

type formView struct {
	Type   string `json:"type"`
	Name   string `json:"name"`
	Config struct {
		Title         string         `json:"title"`
		Description   string         `json:"description"`
		SubmitText    string         `json:"submitText"`
		Thanks        string         `json:"thanks"`
		SubmitAnother *bool          `json:"submitAnother"`
		MaxFileSize   int64          `json:"maxFileSize"`
		Fields        []formQuestion `json:"fields"`
	} `json:"config"`
}

// fileCap is the form's size cap per attached file.
func (v *formView) fileCap() int64 {
	switch c := v.Config.MaxFileSize; {
	case c <= 0:
		return DefaultFormFileSize
	case c > MaxFormFileSize:
		return MaxFormFileSize
	default:
		return c
	}
}

// loadForm reads a form view of the base; a missing view or another type is "not found".
func loadForm(base *Base, viewID string) (*formView, error) {
	raw, ok := base.Doc.view(viewID)
	if !ok {
		return nil, router.NewNotFoundError("Form not found", nil)
	}
	var view formView
	if json.Unmarshal(raw, &view) != nil || view.Type != "form" {
		return nil, router.NewNotFoundError("Form not found", nil)
	}
	return &view, nil
}

// IsFormView reports whether the base has a form view with this id.
func IsFormView(base *Base, viewID string) bool {
	_, err := loadForm(base, viewID)
	return err == nil
}

// shown reports whether a conditional question applies to the answers given so far.
func (q formQuestion) shown(answers map[string]json.RawMessage) bool {
	r := q.ShowIf
	if r == nil || r.Field == "" {
		return true
	}
	v, has := answers[r.Field]
	empty := !has || isNull(v) || string(v) == `""` || string(v) == `[]`
	same := func() bool {
		if string(v) == string(r.Value) {
			return true
		}
		var list []json.RawMessage
		if json.Unmarshal(v, &list) == nil {
			for _, item := range list {
				if string(item) == string(r.Value) {
					return true
				}
			}
		}
		return false
	}
	switch r.Op {
	case "filled":
		return !empty
	case "empty":
		return empty
	case "isNot":
		return !same()
	default:
		return same()
	}
}

// FormFile is an attached file of a submission as the form page sends it. Receipt is set by a public form's upload
// and proves the file came through that link; it is never stored.
type FormFile struct {
	Blob    string `json:"blob"`
	Name    string `json:"name"`
	Size    int64  `json:"size"`
	Mime    string `json:"mime"`
	Receipt string `json:"receipt,omitempty"`
}

// FormSubmission is one submission of a form.
type FormSubmission struct {
	ViewID  string
	Actor   string
	Answers map[string]json.RawMessage
	// Public marks a visitor of a public link: only the questions a public form may ask are accepted, answers are
	// checked against the field's options and lengths, and every file needs a receipt CheckFile accepts.
	Public bool
	// CheckFile accepts or refuses an attached file of a public submission (nil refuses every file).
	CheckFile func(f FormFile) bool
}

// SubmitForm checks the answers against the form view and creates the row. It returns the created row.
func SubmitForm(app core.App, base *Base, sub FormSubmission) (*Row, error) {
	view, err := loadForm(base, sub.ViewID)
	if err != nil {
		return nil, err
	}
	asked := map[string]formQuestion{}
	for _, q := range view.Config.Fields {
		f, ok := base.Doc.field(q.ID)
		if !ok || (sub.Public && !publicAskable(f)) {
			continue
		}
		asked[q.ID] = q
	}
	for fid := range sub.Answers {
		if _, ok := asked[fid]; !ok {
			return nil, opError(fmt.Sprintf("%s is not a question of this form", fid))
		}
	}
	cells := map[string]CellIn{}
	for _, q := range view.Config.Fields {
		if _, ok := asked[q.ID]; !ok {
			continue
		}
		f, ok := base.Doc.field(q.ID)
		if !ok || f.Type.computed() || f.Type.virtual() {
			continue
		}
		v := sub.Answers[q.ID]
		if !q.shown(sub.Answers) {
			continue // a hidden question takes no answer and is not required
		}
		if isNull(v) || strings.TrimSpace(string(v)) == `""` || string(v) == `[]` {
			if q.Required {
				return nil, opError(f.Name + " is required")
			}
			continue
		}
		if sub.Public {
			if err := checkPublicAnswer(f, v); err != nil {
				return nil, err
			}
		}
		if f.Type == TypeAttachment {
			if v, err = checkFiles(app, base, view, f, v, sub); err != nil {
				return nil, err
			}
		}
		cells[q.ID] = CellIn{V: v}
	}
	res, err := ApplyBatch(app, base, sub.Actor, []Op{{Op: "create", Cells: cells}})
	if err != nil {
		return nil, err
	}
	if len(res.Rejected) > 0 {
		return nil, opError(res.Rejected[0].Error)
	}
	if len(res.Rows) == 0 {
		return nil, fmt.Errorf("submit form %s: no row was created", sub.ViewID)
	}
	return &res.Rows[0], nil
}

// checkFiles holds the attached files of an answer to the form's cap and returns the cell to store (receipts removed).
// A member's file is measured by its stored blob when the workspace has it; a visitor's file needs a valid receipt.
func checkFiles(app core.App, base *Base, view *formView, f FieldDef, v json.RawMessage, sub FormSubmission) (json.RawMessage, error) {
	var files []FormFile
	if json.Unmarshal(v, &files) != nil {
		return nil, opError(f.Name + " expects a list of files")
	}
	limit := view.fileCap()
	for i := range files {
		file := &files[i]
		if !shaPattern.MatchString(file.Blob) {
			return nil, opError(f.Name + " expects files with a blob hash")
		}
		if sub.Public {
			if sub.CheckFile == nil || !sub.CheckFile(*file) {
				return nil, opError(f.Name + ": a file was not uploaded through this form")
			}
			// The name and type are the visitor's words: bounded, and a type that does not look like one is dropped.
			if utf8.RuneCountInString(file.Name) > 255 {
				file.Name = string([]rune(file.Name)[:255])
			}
			if !mimePattern.MatchString(file.Mime) {
				file.Mime = ""
			}
		} else {
			var size int64
			err := app.DB().NewQuery("SELECT size FROM blobs WHERE workspace = {:ws} AND sha256 = {:sha}").Bind(dbx.Params{"ws": base.Workspace, "sha": file.Blob}).Row(&size)
			if err == nil && size > 0 {
				file.Size = size
			}
		}
		if file.Size > limit {
			return nil, router.NewApiError(http.StatusRequestEntityTooLarge, fmt.Sprintf("%s: %s is larger than this form accepts", f.Name, file.Name), nil)
		}
		file.Receipt = ""
	}
	out, err := json.Marshal(files)
	if err != nil {
		return nil, fmt.Errorf("store the files of %s: %w", f.Name, err)
	}
	return out, nil
}

func handleFormSubmit(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var body struct {
		Cells map[string]json.RawMessage `json:"cells"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	row, err := SubmitForm(e.App, b, FormSubmission{ViewID: e.Request.PathValue("viewId"), Actor: userID(e), Answers: body.Cells})
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"row": row, "rowsEpoch": epochOf(b.ID)})
}
