// @file comments.go
// @description The comment thread of a record: list, add, edit your own, delete your own, resolve and reopen; the open-comment counts of a base for the grid and card badges; mentions of members and pages in a comment, and the notifications they and new replies send.
// Used by: routes (RegisterRoutes). Contract in docs/api/bases.md (Comments).
//
// Comments live in `base_row_comments` (migration 044f), keyed by (base, row), never in the row's `data`, so they do not
// sync, export or count against the row. A comment's text is plain; a mention is a token `@[Name](user:<id>)` and a
// page link `@[Title](item:<id>)`, which only the record panel renders. Adding a comment writes a `_comment` event to
// the row history so the thread shows in "History", notifies the members it mentions (kind mention) and the people
// who already wrote in or were mentioned in the thread (kind comment), and nudges open panels on "comments/<baseId>".
// Every member of the workspace may read, add and resolve; only the author edits or deletes a comment.
package bases

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/notify"
	"drift/internal/realtime"
)

// Limits of comments.
const (
	MaxCommentRunes  = 10_000
	MaxThreadComment = 500
	maxMentions      = 50
)

// Comment is one comment of a record's thread.
type Comment struct {
	ID         string   `db:"id" json:"id"`
	Row        string   `db:"row" json:"row"`
	Author     string   `db:"author" json:"author"`
	Body       string   `db:"body" json:"body"`
	Mentions   []string `db:"-" json:"mentions"`
	Resolved   string   `db:"resolved" json:"resolved"`
	ResolvedBy string   `db:"resolvedBy" json:"resolvedBy"`
	Edited     string   `db:"edited" json:"edited"`
	Created    string   `db:"created" json:"created"`

	MentionsRaw string `db:"mentions" json:"-"`
}

// mentionPattern finds the member mentions of a comment: @[Name](user:<id>).
var mentionPattern = regexp.MustCompile(`@\[[^\]\n]{1,200}\]\(user:([a-z0-9]{15})\)`)

// MentionedUsers lists the distinct user ids a text mentions, in order of appearance.
func MentionedUsers(text string) []string {
	seen := map[string]bool{}
	var out []string
	for _, m := range mentionPattern.FindAllStringSubmatch(text, maxMentions) {
		if !seen[m[1]] {
			seen[m[1]] = true
			out = append(out, m[1])
		}
	}
	return out
}

// PlainText is the comment as it reads: every token replaced by "@Name".
func PlainText(text string) string {
	return tokenPattern.ReplaceAllString(text, "@$1")
}

var tokenPattern = regexp.MustCompile(`@\[([^\]\n]{1,200})\]\((?:user|item):[a-z0-9]{15}\)`)

// members keeps the ids of the workspace's members among ids.
func members(app core.App, workspace string, ids []string) ([]string, error) {
	var out []string
	for _, id := range ids {
		var n int
		if err := app.DB().NewQuery("SELECT COUNT(*) FROM workspace_members WHERE workspace = {:w} AND user = {:u}").
			Bind(dbx.Params{"w": workspace, "u": id}).Row(&n); err != nil {
			return nil, err
		}
		if n > 0 {
			out = append(out, id)
		}
	}
	return out, nil
}

func checkBody(body string) (string, error) {
	body = strings.TrimSpace(body)
	if body == "" {
		return "", badRequest("a comment needs text")
	}
	if utf8.RuneCountInString(body) > MaxCommentRunes {
		return "", badRequest("a comment holds at most %d characters", MaxCommentRunes)
	}
	return body, nil
}

// liveRow checks that the row belongs to the base and is not trashed.
func liveRow(app core.App, b *Base, rid string) error {
	if !itemIDPattern.MatchString(rid) {
		return router.NewNotFoundError("Row not found", nil)
	}
	var deleted string
	err := app.DB().NewQuery("SELECT deleted FROM base_rows WHERE id = {:r} AND base = {:b}").Bind(dbx.Params{"r": rid, "b": b.ID}).Row(&deleted)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && deleted != "") {
		return router.NewNotFoundError("Row not found", nil)
	}
	return err
}

// RowTitle is "Base › Row" as notifications and task links show it.
func RowTitle(app core.App, b *Base, rid string) string {
	title := RowTitles(app, b, []string{rid})[rid]
	if title == "" {
		title = "Untitled"
	}
	return itemTitle(b.Name) + " › " + title
}

// RowTitles names rows by their primary value as the grid shows it ("" when empty or missing).
func RowTitles(app core.App, b *Base, ids []string) map[string]string {
	out := map[string]string{}
	rows, err := ByIDs(app, b, ids, false)
	if err != nil {
		return out
	}
	primary := b.primaryField()
	for _, r := range rows {
		out[r.ID] = strings.TrimSpace(exportText(primary, rowValue(primary, r), false))
	}
	return out
}

// Comments lists a row's thread, oldest first.
func Comments(app core.App, baseID, rid string) ([]Comment, error) {
	out := []Comment{}
	err := app.DB().NewQuery("SELECT id, row, author, body, mentions, resolved, resolvedBy, edited, created FROM base_row_comments WHERE base = {:b} AND row = {:r} ORDER BY created, rowid LIMIT {:n}").
		Bind(dbx.Params{"b": baseID, "r": rid, "n": MaxThreadComment}).All(&out)
	if err != nil {
		return nil, fmt.Errorf("read the comments of row %s: %w", rid, err)
	}
	for i := range out {
		out[i].fill()
	}
	return out, nil
}

func (c *Comment) fill() {
	c.Mentions = []string{}
	_ = json.Unmarshal([]byte(c.MentionsRaw), &c.Mentions)
}

func loadComment(app core.App, baseID, rid, cid string) (*Comment, error) {
	var c Comment
	err := app.DB().NewQuery("SELECT id, row, author, body, mentions, resolved, resolvedBy, edited, created FROM base_row_comments WHERE id = {:c} AND base = {:b} AND row = {:r}").
		Bind(dbx.Params{"c": cid, "b": baseID, "r": rid}).One(&c)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, router.NewNotFoundError("Comment not found", nil)
	}
	if err != nil {
		return nil, err
	}
	c.fill()
	return &c, nil
}

// AddComment stores a comment, records it in the row history and notifies the people it concerns.
func AddComment(app core.App, b *Base, actor, rid, body string) (*Comment, error) {
	body, err := checkBody(body)
	if err != nil {
		return nil, err
	}
	if err := liveRow(app, b, rid); err != nil {
		return nil, err
	}
	mentioned, err := members(app, b.Workspace, MentionedUsers(body))
	if err != nil {
		return nil, err
	}
	stamp := dbTime(clock())
	c := &Comment{ID: core.GenerateDefaultRandomId(), Row: rid, Author: actor, Body: body, Mentions: append([]string{}, mentioned...), Created: stamp}
	mentionsJSON, _ := json.Marshal(c.Mentions)
	title := RowTitle(app, b, rid)
	var notified []string
	err = app.RunInTransaction(func(tx core.App) error {
		// The people already in the thread: who wrote in it and who was mentioned in it.
		var thread []string
		if err := tx.DB().NewQuery(`SELECT author FROM base_row_comments WHERE base = {:b} AND row = {:r}
			UNION SELECT j.value FROM base_row_comments c, json_each(c.mentions) j WHERE c.base = {:b} AND c.row = {:r}`).
			Bind(dbx.Params{"b": b.ID, "r": rid}).Column(&thread); err != nil {
			return fmt.Errorf("read the thread of row %s: %w", rid, err)
		}
		if _, err := tx.DB().NewQuery(`INSERT INTO base_row_comments (id, workspace, base, row, author, body, mentions, created, updated)
			VALUES ({:id}, {:ws}, {:b}, {:r}, {:a}, {:body}, {:m}, {:t}, {:t})`).
			Bind(dbx.Params{"id": c.ID, "ws": b.Workspace, "b": b.ID, "r": rid, "a": actor, "body": body, "m": string(mentionsJSON), "t": stamp}).Execute(); err != nil {
			return fmt.Errorf("add a comment to row %s: %w", rid, err)
		}
		event, _ := json.Marshal(map[string]string{"comment": c.ID, "text": notify.Excerpt(PlainText(body))})
		if _, err := tx.DB().NewQuery("INSERT INTO base_row_events (created, base, row, actor, field, before, after) VALUES ({:t}, {:b}, {:r}, {:a}, '_comment', NULL, {:after})").
			Bind(dbx.Params{"t": stamp, "b": b.ID, "r": rid, "a": actor, "after": string(event)}).Execute(); err != nil {
			return fmt.Errorf("record a comment in the row history: %w", err)
		}
		n := notify.Notification{Workspace: b.Workspace, Actor: actor, Base: b.ID, Row: rid, Comment: c.ID, Title: title, Excerpt: PlainText(body)}
		n.Kind = notify.KindMention
		first, err := notify.Add(tx, n, mentioned)
		if err != nil {
			return err
		}
		skip := map[string]bool{}
		for _, u := range mentioned {
			skip[u] = true
		}
		var rest []string
		for _, u := range thread {
			if !skip[u] {
				rest = append(rest, u)
			}
		}
		if rest, err = members(tx, b.Workspace, rest); err != nil {
			return err
		}
		n.Kind = notify.KindComment
		second, err := notify.Add(tx, n, rest)
		notified = append(first, second...)
		return err
	})
	if err != nil {
		return nil, err
	}
	notify.Publish(app, b.Workspace, notified)
	publishThread(app, b, rid, "added")
	return c, nil
}

// EditComment changes the text of the actor's own comment or resolves (any member) or reopens it.
func EditComment(app core.App, b *Base, actor, rid, cid string, body *string, resolved *bool) (*Comment, error) {
	c, err := loadComment(app, b.ID, rid, cid)
	if err != nil {
		return nil, err
	}
	stamp := dbTime(clock())
	if body != nil {
		if c.Author != actor {
			return nil, router.NewForbiddenError("Only the author can edit a comment", nil)
		}
		text, err := checkBody(*body)
		if err != nil {
			return nil, err
		}
		mentioned, err := members(app, b.Workspace, MentionedUsers(text))
		if err != nil {
			return nil, err
		}
		// People mentioned for the first time by the edit are told; the ones mentioned before were told already.
		before := map[string]bool{}
		for _, u := range c.Mentions {
			before[u] = true
		}
		var added []string
		for _, u := range mentioned {
			if !before[u] {
				added = append(added, u)
			}
		}
		raw, _ := json.Marshal(append([]string{}, mentioned...))
		var notified []string
		err = app.RunInTransaction(func(tx core.App) error {
			if _, err := tx.DB().NewQuery("UPDATE base_row_comments SET body = {:body}, mentions = {:m}, edited = {:t}, updated = {:t} WHERE id = {:c}").
				Bind(dbx.Params{"body": text, "m": string(raw), "t": stamp, "c": cid}).Execute(); err != nil {
				return fmt.Errorf("edit comment %s: %w", cid, err)
			}
			n := notify.Notification{Workspace: b.Workspace, Kind: notify.KindMention, Actor: actor, Base: b.ID, Row: rid, Comment: cid, Title: RowTitle(tx, b, rid), Excerpt: PlainText(text)}
			var err error
			notified, err = notify.Add(tx, n, added)
			return err
		})
		if err != nil {
			return nil, err
		}
		notify.Publish(app, b.Workspace, notified)
	}
	if resolved != nil {
		value, by := "", ""
		if *resolved {
			value, by = stamp, actor
		}
		if _, err := app.DB().NewQuery("UPDATE base_row_comments SET resolved = {:v}, resolvedBy = {:by}, updated = {:t} WHERE id = {:c}").
			Bind(dbx.Params{"v": value, "by": by, "t": stamp, "c": cid}).Execute(); err != nil {
			return nil, fmt.Errorf("resolve comment %s: %w", cid, err)
		}
	}
	publishThread(app, b, rid, "changed")
	return loadComment(app, b.ID, rid, cid)
}

// DeleteComment removes the actor's own comment and the notifications it sent.
func DeleteComment(app core.App, b *Base, actor, rid, cid string) error {
	c, err := loadComment(app, b.ID, rid, cid)
	if err != nil {
		return err
	}
	if c.Author != actor {
		return router.NewForbiddenError("Only the author can delete a comment", nil)
	}
	err = app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery("DELETE FROM base_row_comments WHERE id = {:c}").Bind(dbx.Params{"c": cid}).Execute(); err != nil {
			return fmt.Errorf("delete comment %s: %w", cid, err)
		}
		_, err := tx.DB().NewQuery("DELETE FROM notifications WHERE base = {:b} AND row = {:r} AND comment = {:c} AND base != ''").
			Bind(dbx.Params{"b": b.ID, "r": rid, "c": cid}).Execute()
		return err
	})
	if err != nil {
		return err
	}
	publishThread(app, b, rid, "deleted")
	return nil
}

// CommentCounts returns the number of open (unresolved) comments of each row of the base that has any.
func CommentCounts(app core.App, baseID string) (map[string]int, error) {
	var rows []struct {
		Row string `db:"row"`
		N   int    `db:"n"`
	}
	if err := app.DB().NewQuery("SELECT row, COUNT(*) AS n FROM base_row_comments WHERE base = {:b} AND resolved = '' GROUP BY row").
		Bind(dbx.Params{"b": baseID}).All(&rows); err != nil {
		return nil, fmt.Errorf("count the comments of base %s: %w", baseID, err)
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.Row] = r.N
	}
	return out, nil
}

// PurgeOrphanComments deletes the comments and notifications of rows that no longer exist (after the row purge).
func PurgeOrphanComments(app core.App) error {
	if _, err := app.DB().NewQuery("DELETE FROM base_row_comments WHERE NOT EXISTS (SELECT 1 FROM base_rows r WHERE r.id = base_row_comments.row)").Execute(); err != nil {
		return fmt.Errorf("purge the comments of purged rows: %w", err)
	}
	return notify.ForgetRows(app)
}

func publishThread(app core.App, b *Base, rid, action string) {
	realtime.PublishMembers(app, realtime.CommentsTopic(b.ID), b.Workspace, map[string]any{"base": b.ID, "row": rid, "action": action})
}

func handleComments(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	rid := e.Request.PathValue("rid")
	if !itemIDPattern.MatchString(rid) {
		return router.NewNotFoundError("Row not found", nil)
	}
	list, err := Comments(e.App, b.ID, rid)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"comments": list})
}

func handleAddComment(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var body struct {
		Body string `json:"body"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	c, err := AddComment(e.App, b, userID(e), e.Request.PathValue("rid"), body.Body)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"comment": c})
}

func handleEditComment(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var body struct {
		Body     *string `json:"body"`
		Resolved *bool   `json:"resolved"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	c, err := EditComment(e.App, b, userID(e), e.Request.PathValue("rid"), e.Request.PathValue("cid"), body.Body, body.Resolved)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"comment": c})
}

func handleDeleteComment(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	if err := DeleteComment(e.App, b, userID(e), e.Request.PathValue("rid"), e.Request.PathValue("cid")); err != nil {
		return asHTTP(err)
	}
	return e.NoContent(http.StatusNoContent)
}

func handleCommentCounts(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	counts, err := CommentCounts(e.App, b.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"counts": counts})
}
