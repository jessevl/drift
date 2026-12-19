# Notifications API

Implemented in `backend/internal/notify`. The inbox of one person in one workspace: what a notification opens lives in that workspace. Both endpoints need a signed-in user who is a member of the workspace (401, 403). Notifications are written only by the server, in the transaction of what caused them, into the plain table `notifications`.

| Kind | Sent when |
| --- | --- |
| `mention` | someone mentions you in a comment on a record of a base (`@[Name](user:<id>)`), or adds you in an edit of their comment |
| `comment` | someone comments on a record whose thread you wrote in or were mentioned in |
| `cell` | someone mentions you with "@Name" in a long-text cell of a record (see [bases.md](bases.md), Connected records) |

Nobody is notified of their own action, and nobody twice for one comment.

## `GET /api/me/notifications?workspace=&before=&limit=`

The newest first, `limit` 1 to 100 (default 30), before a `created` time when `before` is given:

```json
{ "notifications": [ { "id": "...", "workspace": "...", "kind": "mention", "actor": "<user id>", "base": "<base id>", "row": "<row id>",
                       "comment": "<comment id>", "title": "Launch › Book venue", "excerpt": "Over to you @Ana", "read": "", "created": "..." } ],
  "unread": 3, "next": "<created of the last one, when there may be more>" }
```

`title` and `excerpt` are kept as they were when the notification was sent (the excerpt is at most 200 characters, mentions written as "@Name"). `read` is `''` while unread. A client opens a record notification at `/i/<base>?row=<row>`.

## `POST /api/me/notifications/read`

Body `{workspace, ids?: [...] (at most 100), all?: true, unread?: true}`: marks the listed notifications read, or every unread one of the workspace with `all`, or unread again with `unread`. 400 without `ids` or `all`. Answers `{unread}`.

## Realtime and retention

A new notification, and a change of what is read, sends `{workspace, action: "new" | "read"}` on the topic `notifications/<userId>`, delivered only to that user's own connections; clients reload the inbox. The nightly job that purges trashed rows deletes the notifications about rows that no longer exist, read notifications older than 90 days and every notification older than 180 days. Purging a base deletes the notifications about its records; deleting a comment deletes the notifications it sent.

## Indexes

`idx_notifications_user (user, workspace, created)` serves the list, the partial `idx_notifications_unread (user, workspace) WHERE read = ''` the unread count, and `idx_notifications_base (base, row) WHERE base != ''` the purges; `backend/migrations/row_comments_test.go` asserts each plan.
