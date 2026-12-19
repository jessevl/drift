// @file rows.go
// @description Smart folders that show records of bases (`show: ["row"]`): the rule tree becomes a bases.SmartRowQuery for the viewer (relative dates resolved in their time zone and week, "me" as them, the scope as a path range), which internal/bases evaluates base by base.
// Used by: evaluate.go (Evaluate), routes.go (CountDoc).
//
// Records are never items, so these folders do not go through the arms, the keyset cursor or the item hydration:
// the answer is one page of at most MaxLimit records (no next cursor) and the count is the same evaluation capped
// at CountCap, both under the statement timeout. Rules on fields that do not apply to records are false.
package engine

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/smart"
)

// PlanRows names the plan of a records smart folder.
const PlanRows = "rows"

// rowQuery translates the document for the viewer.
func rowQuery(ctx Context, doc smart.Doc, limit int) (bases.SmartRowQuery, error) {
	q := bases.SmartRowQuery{Workspace: ctx.Workspace, Me: ctx.UserID, Root: rowNode(ctx, doc.Root), Limit: limit, Desc: doc.Display.SortDir == "desc"}
	switch doc.Display.SortBy {
	case "created", "name":
		q.Sort = doc.Display.SortBy
	case "due":
		doc.Root.Walk(func(r smart.Rule) {
			if r.Field == "cell_date" && q.SortColumn == "" {
				q.Sort, q.SortColumn = "date", r.Column
			}
		})
	}
	if q.Sort == "" {
		q.Sort = "modified"
	}
	if doc.Scope.Kind == "folder" {
		if doc.Scope.Folder == smart.RootFolder {
			q.ScopeDirect = !doc.Scope.Subtree
			return q, nil
		}
		var path string
		err := ctx.App.DB().NewQuery("SELECT path FROM items WHERE id = {:id} AND workspace = {:ws} AND deleted = ''").
			Bind(dbx.Params{"id": doc.Scope.Folder, "ws": ctx.Workspace}).Row(&path)
		if errors.Is(err, sql.ErrNoRows) {
			q.ScopeDirect, q.ScopeParent = true, "\x00missing" // a missing folder holds nothing
			return q, nil
		}
		if err != nil {
			return q, err
		}
		if doc.Scope.Subtree {
			q.ScopeFrom = path + doc.Scope.Folder + "/"
			q.ScopeTo = q.ScopeFrom + "\U0010FFFF"
		} else {
			q.ScopeDirect, q.ScopeParent = true, doc.Scope.Folder
		}
	}
	return q, nil
}

func rowNode(ctx Context, g smart.Group) bases.SmartNode {
	n := bases.SmartNode{Any: g.Op == "any"}
	for _, node := range g.Rules {
		switch {
		case node.Group != nil:
			n.Children = append(n.Children, rowNode(ctx, *node.Group))
		case node.Rule != nil:
			n.Children = append(n.Children, bases.SmartNode{Cond: rowCond(ctx, *node.Rule)})
		}
	}
	return n
}

// never is a condition no record meets: a rule on a field records do not have.
var never = &bases.SmartCond{Kind: "base", Op: "is"}

func rowCond(ctx Context, r smart.Rule) *bases.SmartCond {
	f, o, v, err := r.Resolve()
	if err != nil || !smart.AppliesTo(f, o, smart.RowKind) {
		return never
	}
	c := &bases.SmartCond{Column: r.Column, Op: r.Op}
	switch r.Field {
	case "name":
		c.Kind, c.Values = "name", []string{v.Text}
	case "created", "modified":
		iv, _ := ctx.resolve(r.Op, v)
		c.Kind, c.Op = r.Field, "range"
		c.From, c.To = iv.instants()
	case "base":
		c.Kind, c.Values = "base", v.Strings
	case "cell_person":
		c.Kind, c.Values = "person", v.Strings
	case "cell_option":
		c.Kind, c.Values = "option", []string{v.Text}
	case "cell_text":
		c.Kind, c.Values = "text", []string{v.Text}
	case "cell_checkbox":
		c.Kind, c.Op = "checkbox", map[string]string{"is_checked": "checked", "is_unchecked": "unchecked"}[r.Op]
	case "cell_date":
		c.Kind, c.Op = "date", "range"
		switch r.Op {
		case "is_empty":
			c.Op = "empty"
		case "is_overdue":
			c.To = ctx.today().Format(dayLayout)
		default:
			iv, _ := ctx.resolve(r.Op, v)
			c.From, c.To = iv.days()
		}
	default:
		return never
	}
	if c.Op == "is_empty" {
		c.Op = "empty"
	}
	return c
}

// evaluateRows answers a records smart folder: one page, no cursor.
func evaluateRows(ctx Context, doc smart.Doc, limit int) (Result, error) {
	res := Result{Rows: []Row{}, Plan: PlanRows}
	q, err := rowQuery(ctx, doc, limit)
	if err != nil {
		return res, err
	}
	qctx, cancel := context.WithTimeout(context.Background(), ScanTimeout)
	defer cancel()
	found, err := bases.SmartRows(qctx, ctx.App, q)
	if err != nil {
		return res, err
	}
	for i := range found.Rows {
		res.Rows = append(res.Rows, Row{Kind: "row", Record: &found.Rows[i]})
	}
	total := len(found.Rows)
	res.Total, res.TotalCapped, res.Partial = &total, found.Capped, found.Partial
	return res, nil
}

// countRows counts a records smart folder up to CountCap within the deadline.
func countRows(ctx Context, doc smart.Doc, deadline time.Time) (*countValue, error) {
	q, err := rowQuery(ctx, doc, CountCap)
	if err != nil {
		return nil, err
	}
	qctx, cancel := contextUntil(deadline)
	defer cancel()
	found, err := bases.SmartRows(qctx, ctx.App, q)
	if err != nil {
		return nil, err
	}
	if found.Partial {
		return nil, context.DeadlineExceeded
	}
	return &countValue{Total: len(found.Rows), Capped: found.Capped}, nil
}
