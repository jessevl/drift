// @file officelock.go
// @description File locks held by Drift's document editor (the built-in, in-browser editor): take, refresh, release, the editing-session bookkeeping, and the "who is editing" query other writers use.
// Used by: internal/office (the editor's lock, heartbeat, release and save), internal/uploads (replace), internal/webdav (PUT), internal/versions (restore), internal/imageedit.
//
// This is a leaf package (database access only) so the writers that must respect a lock can import it without
// pulling in the editor's handlers. A lock is a soft hold: it lives Lifetime unless the open page's heartbeat renews
// it, and an expired lock counts as no lock (the row is replaced by the next Take and removed by Purge).
package officelock

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Lifetime is how long a lock lasts without the editor's heartbeat (every 30 seconds), so a tab that dies frees the
// file within minutes.
const Lifetime = 2 * time.Minute

// IDPrefix starts every lock id; the rest is random. Do not change it: locks taken before an upgrade must stay valid.
const IDPrefix = "builtin:"

// Valid tells whether a string has the shape of a lock id.
func Valid(id string) bool { return strings.HasPrefix(id, IDPrefix) && len(id) <= maxIDLen }

// VersionLabel labels the version an editing session produces. Retention treats it like no label (editor versions
// expire like any other), unlike a label a person typed.
const VersionLabel = "Edited in the document editor"

// maxIDLen bounds a lock id sent by a client.
const maxIDLen = 64

// stamp is the storage format of dates (the same as PocketBase's).
const stamp = "2006-01-02 15:04:05.000Z"

// Format writes a time the way the collections store it.
func Format(t time.Time) string { return t.UTC().Format(stamp) }

// Parse reads a stored date; an empty or malformed value is the zero time.
func Parse(s string) time.Time {
	t, err := time.Parse(stamp, s)
	if err != nil {
		return time.Time{}
	}
	return t
}

// Lock is a live lock row.
type Lock struct {
	Item           string `db:"item"`
	ID             string `db:"lock"`
	Owner          string `db:"owner"`
	OwnerName      string `db:"ownerName"`
	Expires        string `db:"expires"`
	SessionVersion string `db:"sessionVersion"`
	SessionStart   string `db:"sessionStart"`
}

const columns = `l.item, l.lock, l.owner, COALESCE(u.name, '') AS ownerName, COALESCE(l.expires, '') AS expires,
	COALESCE(l.sessionVersion, '') AS sessionVersion, COALESCE(l.sessionStart, '') AS sessionStart`

// Current returns the item's live lock, or nil when there is none or it has expired.
func Current(db dbx.Builder, item string, now time.Time) (*Lock, error) {
	var l Lock
	err := db.NewQuery("SELECT " + columns + ` FROM office_locks l LEFT JOIN users u ON u.id = l.owner
		WHERE l.item = {:item} AND l.expires > {:now}`).Bind(dbx.Params{"item": item, "now": Format(now)}).One(&l)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read the editor lock of %s: %w", item, err)
	}
	return &l, nil
}

// LockedBy reports who holds the editor lock on the item: the holder's display name, or "" and false.
func LockedBy(db dbx.Builder, item string, now time.Time) (string, bool, error) {
	l, err := Current(db, item, now)
	if err != nil || l == nil {
		return "", false, err
	}
	name := l.OwnerName
	if name == "" {
		name = "someone"
	}
	return name, true, nil
}

// Message is the sentence other writers show while a lock is held.
func Message(holder string) string { return "Being edited in the document editor by " + holder }

// Take locks the item with id for the owner. When a different live lock exists it returns that lock's id and false.
// Taking the lock that is already held (same id) refreshes it.
func Take(app core.App, item, id, owner string, now time.Time) (current string, ok bool, err error) {
	err = app.RunInTransaction(func(tx core.App) error {
		l, err := Current(tx.DB(), item, now)
		if err != nil {
			return err
		}
		exp := Format(now.Add(Lifetime))
		switch {
		case l != nil && l.ID == id:
			_, err = tx.DB().NewQuery("UPDATE office_locks SET expires = {:exp} WHERE item = {:item}").Bind(dbx.Params{"exp": exp, "item": item}).Execute()
			ok = true
		case l != nil:
			current = l.ID
		default:
			if _, err = tx.DB().NewQuery("DELETE FROM office_locks WHERE item = {:item}").Bind(dbx.Params{"item": item}).Execute(); err != nil {
				return err
			}
			_, err = tx.DB().NewQuery(`INSERT INTO office_locks (id, created, item, lock, owner, expires, sessionVersion, sessionStart)
				VALUES ({:id}, {:now}, {:item}, {:lock}, {:owner}, {:exp}, '', '')`).
				Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "now": Format(now), "item": item, "lock": id, "owner": owner, "exp": exp}).Execute()
			ok = true
		}
		return err
	})
	if err != nil {
		return "", false, fmt.Errorf("lock %s: %w", item, err)
	}
	return current, ok, nil
}

// Refresh extends the lock when the id matches. Otherwise it returns the current id ("" when unlocked) and false.
func Refresh(app core.App, item, id string, now time.Time) (current string, ok bool, err error) {
	l, err := Current(app.DB(), item, now)
	if err != nil {
		return "", false, err
	}
	if l == nil || l.ID != id {
		return idOf(l), false, nil
	}
	_, err = app.DB().NewQuery("UPDATE office_locks SET expires = {:exp} WHERE item = {:item}").Bind(dbx.Params{"exp": Format(now.Add(Lifetime)), "item": item}).Execute()
	return id, err == nil, err
}

// Release removes the lock when the id matches, which also closes the editing session. Otherwise it returns the
// current id ("" when unlocked) and false.
func Release(app core.App, item, id string, now time.Time) (current string, ok bool, err error) {
	l, err := Current(app.DB(), item, now)
	if err != nil {
		return "", false, err
	}
	if l == nil || l.ID != id {
		return idOf(l), false, nil
	}
	_, err = app.DB().NewQuery("DELETE FROM office_locks WHERE item = {:item}").Bind(dbx.Params{"item": item}).Execute()
	return "", err == nil, err
}

// SetSession records the version row the current editing session writes into.
func SetSession(db dbx.Builder, item, version string, start time.Time) error {
	_, err := db.NewQuery("UPDATE office_locks SET sessionVersion = {:v}, sessionStart = {:s} WHERE item = {:item}").
		Bind(dbx.Params{"v": version, "s": Format(start), "item": item}).Execute()
	return err
}

// Purge deletes expired locks and returns how many there were. The nightly job calls it.
func Purge(app core.App, now time.Time) (int64, error) {
	res, err := app.DB().NewQuery("DELETE FROM office_locks WHERE expires <= {:now}").Bind(dbx.Params{"now": Format(now)}).Execute()
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func idOf(l *Lock) string {
	if l == nil {
		return ""
	}
	return l.ID
}
