// @file compile.go
// @description Turns a smart-folder document into SQL: one query per arm (an items arm per group of shown kinds that the rules treat alike), with bound parameters only.
// Used by: evaluate.go, counts.go.
//
// A rule whose field does not apply to a shown kind makes that kind not match (it compiles to FALSE), so the shown
// kinds are grouped by which rules apply to them and each group becomes its own arm. Arms can overlap (a photo is also a
// file); the merge in evaluate.go drops the duplicates. Which rules are seekable (served by an index) decides the plan.
package engine

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/items"
	"drift/internal/smart"
)

// Plan classes reported to the builder.
const (
	PlanIndexed     = "indexed"
	PlanOrderedScan = "ordered-scan"
	PlanScan        = "scan"
)

// arm is one query of a smart folder.
type arm struct {
	name  string // "items:0"
	from  string
	where string // the whole filter: workspace, trash, access, shown kinds and rules
	// seekable is true when the rules include one an index serves.
	seekable bool
	params   dbx.Params
}

type compiled struct {
	arms []arm
	plan string
	sort sortSpec
}

// builder collects parameters; its keys never repeat because the counter only grows.
type builder struct {
	ctx    Context
	params dbx.Params
	n      int
	// driven is the rule the FROM clause already enforces (see driver.go); it compiles to nothing.
	driven *smart.Rule
}

func (b *builder) bind(v any) string {
	b.n++
	key := fmt.Sprintf("s%d", b.n)
	b.params[key] = v
	return "{:" + key + "}"
}

// list binds the values for an IN list.
func (b *builder) list(values []string) string {
	marks := make([]string, len(values))
	for i, v := range values {
		marks[i] = b.bind(v)
	}
	return strings.Join(marks, ",")
}

// people resolves the `me` token and binds the list.
func (b *builder) people(values []string) string {
	resolved := make([]string, len(values))
	for i, v := range values {
		resolved[i] = v
		if v == smart.MeToken {
			resolved[i] = b.ctx.UserID
		}
	}
	return b.list(resolved)
}

// kindSQL is the listing filter's SQL for glyph kinds, over the unqualified columns of one items row. It shares the
// builder's parameter map: the filter keys its parameters by the map's length, which only grows.
func (b *builder) kindSQL(kinds []string) string {
	f := items.ListFilters{Kinds: kinds}
	return f.SQL(b.params)
}

// itemKindCond is the row condition of one shown kind on the items arm.
func (b *builder) itemKindCond(kind string) string {
	switch kind {
	case "file":
		return "type = 'file'"
	case "photo":
		return "(type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%'))"
	case "page":
		return b.kindSQL([]string{"page"})
	case "board":
		return "type = 'whiteboard'"
	case "folder":
		return b.kindSQL([]string{"folder"})
	}
	return "0"
}

var itemShowKinds = []string{"file", "page", "board", "photo", "folder"}

// applicability tells whether a rule can match rows of a shown kind.
func applicable(r smart.Rule, kind string) bool {
	f, o, _, err := r.Resolve()
	if err != nil {
		return false
	}
	return smart.AppliesTo(f, o, kind)
}

func allRules(g smart.Group) []smart.Rule {
	var out []smart.Rule
	g.Walk(func(r smart.Rule) { out = append(out, r) })
	return out
}

// Compile builds the arms of a document for the viewer.
func Compile(doc smart.Doc, ctx Context) (compiled, error) {
	out := compiled{sort: sortOf(doc.Display), plan: PlanIndexed}
	if doc.NoItems {
		return out, nil // a stored folder that showed only tasks
	}
	show := doc.Show
	everything := len(show) == 0
	if everything {
		show = smart.ShowKinds
	}
	rules := allRules(doc.Root)

	// Group the item kinds by which rules apply to them.
	type group struct {
		signature string
		kinds     []string
	}
	var groups []group
	for _, kind := range itemShowKinds {
		if !contains(show, kind) {
			continue
		}
		var sig strings.Builder
		for _, r := range rules {
			if applicable(r, kind) {
				sig.WriteByte('1')
			} else {
				sig.WriteByte('0')
			}
		}
		placed := false
		for i := range groups {
			if groups[i].signature == sig.String() {
				groups[i].kinds = append(groups[i].kinds, kind)
				placed = true
				break
			}
		}
		if !placed {
			groups = append(groups, group{sig.String(), []string{kind}})
		}
	}

	for i, g := range groups {
		b := &builder{ctx: ctx, params: dbx.Params{}}
		a := arm{name: fmt.Sprintf("items:%d", i), from: "items", params: b.params}
		first := g.kinds[0]
		var kinds []string
		for _, k := range g.kinds {
			kinds = append(kinds, b.itemKindCond(k))
		}
		if everything && contains(g.kinds, "board") {
			kinds = append(kinds, "type IN ('tasks', 'smart')")
		}
		conds := []string{
			"workspace = " + b.bind(ctx.Workspace),
			"deleted = ''", "hidden = 0",
			accessPredicate(ctx, "items"),
			"(" + strings.Join(kinds, " OR ") + ")",
		}
		if from, driven := b.driverFrom(doc.Root, func(r smart.Rule) bool { return applicable(r, first) }); from != "" {
			a.from, b.driven = from, driven
		}
		tree, seekable := b.group(doc.Root, func(r smart.Rule) bool { return applicable(r, first) })
		conds = append(conds, tree)
		a.seekable = seekable
		if doc.Scope.Kind == "folder" {
			scope, err := b.location(smart.Value{Folder: doc.Scope.Folder, Subtree: doc.Scope.Subtree}, false)
			if err != nil {
				return out, err
			}
			conds = append(conds, scope)
			a.seekable = true
		}
		a.where = strings.Join(conds, " AND ")
		out.arms = append(out.arms, a)
	}

	out.plan = classify(out, doc)
	return out, nil
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// classify names the plan: indexed when an index serves a rule of every arm, ordered-scan when only the sort key has
// an index, scan otherwise. The worst arm decides.
func classify(c compiled, doc smart.Doc) string {
	plan := PlanIndexed
	for _, a := range c.arms {
		switch {
		case a.seekable:
		case c.sort.indexedFor():
			if plan == PlanIndexed {
				plan = PlanOrderedScan
			}
		default:
			plan = PlanScan
		}
	}
	return plan
}

// group compiles a rule group; seekable reports whether an index serves it (an `all` group needs one seekable child,
// an `any` group needs every child to be seekable).
func (b *builder) group(g smart.Group, applies func(smart.Rule) bool) (string, bool) {
	var parts []string
	seekable := g.Op == "any"
	any := 0
	for _, n := range g.Rules {
		var sql string
		var s bool
		switch {
		case n.Group != nil:
			if len(allRules(*n.Group)) == 0 {
				continue
			}
			sql, s = b.group(*n.Group, applies)
		case n.Rule != nil && n.Rule == b.driven:
			sql, s = "1", true
		case n.Rule != nil:
			if !applies(*n.Rule) {
				sql, s = "0", false
			} else {
				var err error
				sql, s, err = b.rule(*n.Rule)
				if err != nil {
					sql, s = "0", false
				}
			}
		default:
			continue
		}
		any++
		parts = append(parts, "("+sql+")")
		if g.Op == "any" {
			seekable = seekable && s
		} else {
			seekable = seekable || s
		}
	}
	if any == 0 {
		return "1", false
	}
	if g.Op == "any" {
		return "(" + strings.Join(parts, " OR ") + ")", seekable
	}
	return "(" + strings.Join(parts, " AND ") + ")", seekable
}
