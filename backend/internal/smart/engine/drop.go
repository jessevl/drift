// @file drop.go
// @description Drop preview: which rules of a smart folder can be applied to dropped items (add a tag, star), and the sentence the drag overlay shows. A drop never moves anything.
// Used by: routes.go. The client applies the actions through the existing patch endpoints.
package engine

import (
	"context"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/smart"
	"drift/internal/workspaces"
)

func contextUntil(deadline time.Time) (context.Context, context.CancelFunc) {
	return context.WithDeadline(context.Background(), deadline)
}

// DropAction is one change a drop can make to the dropped items.
type DropAction struct {
	Field  string `json:"field"` // "tag" or "starred"
	Tag    string `json:"tag,omitempty"`
	Phrase string `json:"phrase"`
}

// DropSkipped is a rule a drop cannot satisfy.
type DropSkipped struct {
	Field  string `json:"field"`
	Reason string `json:"reason"`
}

// DropPreview is the answer of POST /api/smart/drop-preview.
type DropPreview struct {
	Actions  []DropAction  `json:"actions"`
	Skipped  []DropSkipped `json:"skipped"`
	Sentence string        `json:"sentence"`
	// Refused is set when nothing can be applied.
	Refused bool `json:"refused"`
}

// PreviewDrop decides what a drop onto the document would do. Only rules of the top-level `all` group count.
func PreviewDrop(doc smart.Doc) DropPreview {
	out := DropPreview{Actions: []DropAction{}, Skipped: []DropSkipped{}}
	var phrases []string
	names := smart.Names{}
	if doc.Root.Op == "all" {
		for _, n := range doc.Root.Rules {
			if n.Rule == nil {
				continue
			}
			r := *n.Rule
			a, ok := settable(r)
			if !ok {
				out.Skipped = append(out.Skipped, DropSkipped{Field: r.Field, Reason: "can't be set by a drop"})
				continue
			}
			phrase := smart.RulePhrase(r, names)
			a.Phrase = phrase
			out.Actions = append(out.Actions, a)
			phrases = append(phrases, phrase)
		}
	}
	switch {
	case len(out.Actions) == 0:
		out.Refused = true
		out.Sentence = "Nothing here can be set by a drop, so it can't be added."
	case len(out.Skipped) == 0:
		out.Sentence = "It's " + strings.Join(phrases, " and ") + ", so it matches. Its location doesn't change."
	default:
		out.Sentence = "It's " + strings.Join(phrases, " and ") + ". Rules that can't be set (like Kind) are skipped. Its location doesn't change."
	}
	return out
}

// settable reports whether a rule can be satisfied by changing the dropped items.
func settable(r smart.Rule) (DropAction, bool) {
	_, _, v, err := r.Resolve()
	if err != nil {
		return DropAction{}, false
	}
	switch {
	case r.Field == "tag" && r.Op == "has_any" && len(v.Strings) > 0:
		return DropAction{Field: "tag", Tag: v.Strings[0]}, true
	case r.Field == "starred" && r.Op == "is" && v.Bool:
		return DropAction{Field: "starred"}, true
	}
	return DropAction{}, false
}

func dropPreview(e *core.RequestEvent) error {
	var body struct {
		question
		ItemIDs []string `json:"itemIds"`
	}
	if err := e.BindBody(&body); err != nil {
		return badRequest("Invalid request body")
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	doc, err := body.question.load(e)
	if err != nil {
		return err
	}
	if len(body.ItemIDs) == 0 || len(body.ItemIDs) > 500 {
		return badRequest("Send between 1 and 500 itemIds")
	}
	return e.JSON(http.StatusOK, PreviewDrop(doc))
}
