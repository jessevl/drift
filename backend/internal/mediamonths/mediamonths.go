// @file mediamonths.go
// @description The per-month photo counters behind GET /api/media/summary (table `media_months`): the SQL of the triggers that keep them by deltas, the backfill, and the bulk deltas for trashing and restoring a subtree.
// Used by: migrations/022_media_months.go (table, triggers, backfill) and internal/items (trash and restore).
//
// One row per (workspace, month, class) holds the number of live, visible photos of that class and the newest one of
// the month (`cover`, with its `takenLocal` as `coverKey`, so a newer photo replaces it by one comparison), and their
// total size in `bytes` (migration 029; kept by the same deltas, with the file's `size`). Classes:
// `photo` (images), `video`, and `screen` (images marked `meta.screenshot`, also counted as photos). Months are those of the local capture time (`takenLocal`, migration 040a). Starred photos are
// not counted: a favourite is per user, and the favourites list is small and read from `user_item_state`.
//
// Who keeps the table exact, by deltas and never by a COUNT(*) on write:
//   - Triggers on `items` see every insert, hard delete, and change of mime, date, mark, hidden, timelineHidden (a live photo's video, the burst members behind the cover) or workspace, whichever
//     code path wrote it (record hooks, jobs, WebDAV, SQL). They do not watch `deleted`: a folder trash marks up to
//     100k rows with one statement, and a trigger per row cost four seconds of the two-second budget.
//   - Items are counted only inside the Photos folders (package photoscope): the condition reads the workspace's
//     resolved prefixes, so moving a photo into or out of a Photos folder is a plain delta (`path` is a watched column)
//     and a change of the setting rebuilds the workspace's months (RebuildWorkspace).
//   - Trash and restore (the only writers of `deleted`) apply one grouped delta for the whole subtree: Withdraw and Deposit.
//
// The conditions repeat the media queries of internal/items/media.go; change them together. When the cover leaves a
// month, the next newest photo is found by one seek on idx_items_media_local / idx_items_screens_local.
package mediamonths

import (
	"database/sql"
	"fmt"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/photoscope"
)

type class struct {
	name string
	// cond is the class condition on the columns of the row `r` (a table alias, NEW or OLD).
	cond func(r string) string
}

var classes = []class{
	{"photo", func(r string) string { return r + ".mime LIKE 'image/%'" }},
	{"video", func(r string) string { return r + ".mime LIKE 'video/%'" }},
	{"screen", func(r string) string {
		return r + ".mime LIKE 'image/%' AND json_extract(" + r + ".meta, '$.screenshot') = 1"
	}},
}

// visible is the condition a file meets to be counted, except for being live, written for the row `r`.
func visible(r string) string {
	return r + ".type = 'file' AND " + r + ".hidden = 0 AND " + r + ".timelineHidden = 0 AND (" + r + ".mime LIKE 'image/%' OR " + r + ".mime LIKE 'video/%') AND " + photoscope.Condition(r)
}

func live(r string) string { return r + ".deleted = ''" }

func monthOf(r string) string { return "substr(ifnull(" + r + ".takenLocal, ''), 1, 7)" }

// member is the full condition for a row to count toward a class.
func (c class) member(r string) string {
	return "(" + visible(r) + " AND " + live(r) + " AND " + c.cond(r) + ")"
}

// mediaIndexCondition is the partial-index condition of idx_items_media_local, repeated verbatim so the index is used.
func mediaIndexCondition(r string) string {
	return r + ".type = 'file' AND (" + r + ".mime LIKE 'image/%' OR " + r + ".mime LIKE 'video/%') AND " + r + ".deleted = ''"
}

// coverSeek finds the newest live photo of class c in the month of the counter row (table media_months).
func (c class) coverSeek() string {
	return fmt.Sprintf(`(SELECT i.id, i.takenLocal FROM items i
		WHERE i.workspace = media_months.workspace AND %s AND i.hidden = 0 AND i.timelineHidden = 0 AND %s AND %s
			AND i.takenLocal >= media_months.month AND i.takenLocal < media_months.month || '~'
		ORDER BY i.takenLocal DESC, i.id DESC LIMIT 1)`, mediaIndexCondition("i"), c.cond("i"), photoscope.Condition("i"))
}

// addStatement adds the row `r` to its month of class c.
func (c class) addStatement(r string) string {
	return fmt.Sprintf(`INSERT INTO media_months (workspace, month, cls, n, bytes, cover, coverKey)
		SELECT %[1]s.workspace, %[2]s, '%[3]s', 1, %[1]s.size, %[1]s.id, ifnull(%[1]s.takenLocal, '') WHERE %[4]s
		ON CONFLICT (workspace, month, cls) DO UPDATE SET
			n = n + 1,
			bytes = bytes + excluded.bytes,
			cover = CASE WHEN (excluded.coverKey, excluded.cover) > (coverKey, cover) THEN excluded.cover ELSE cover END,
			coverKey = CASE WHEN (excluded.coverKey, excluded.cover) > (coverKey, cover) THEN excluded.coverKey ELSE coverKey END`,
		r, monthOf(r), c.name, c.member(r))
}

// removeStatements take the row `r` out of its month of class c: count down, drop an empty month, and when the row
// was the cover pick the next newest photo of the month.
func (c class) removeStatements(r string) []string {
	key := fmt.Sprintf("workspace = %[1]s.workspace AND month = %[2]s AND cls = '%[3]s'", r, monthOf(r), c.name)
	return []string{
		fmt.Sprintf("UPDATE media_months SET n = n - 1, bytes = bytes - %s.size WHERE %s AND %s", r, key, c.member(r)),
		fmt.Sprintf("DELETE FROM media_months WHERE %s AND n <= 0 AND %s", key, c.member(r)),
		fmt.Sprintf("UPDATE media_months SET (cover, coverKey) = %s WHERE %s AND cover = %s.id AND %s", c.coverSeek(), key, r, c.member(r)),
	}
}

// TriggerStatements are the DROP and CREATE statements of the counter triggers (nine of them).
func TriggerStatements() []string {
	out := slices.Clone(photoscope.Statements) // the conditions read photo_scopes, so it must exist wherever they are created
	for _, c := range classes {
		ai, ad, au := "media_months_"+c.name+"_ai", "media_months_"+c.name+"_ad", "media_months_"+c.name+"_au"
		out = append(out,
			"DROP TRIGGER IF EXISTS "+ai, "DROP TRIGGER IF EXISTS "+ad, "DROP TRIGGER IF EXISTS "+au,
			fmt.Sprintf("CREATE TRIGGER %s AFTER INSERT ON items WHEN %s BEGIN\n%s;\nEND", ai, c.member("NEW"), c.addStatement("NEW")),
			fmt.Sprintf("CREATE TRIGGER %s AFTER DELETE ON items WHEN %s BEGIN\n%s;\nEND", ad, c.member("OLD"), strings.Join(c.removeStatements("OLD"), ";\n")),
			// Fires only when membership, the month or the workspace changes; the many other writes of a photo are skipped.
			// `deleted` is not in the column list: trash and restore apply their own grouped delta (Withdraw, Deposit).
			fmt.Sprintf(`CREATE TRIGGER %s AFTER UPDATE OF type, mime, hidden, timelineHidden, takenAt, takenOffset, meta, workspace, size, path ON items
			WHEN (%s) IS NOT (%s) OR (%s AND (OLD.takenLocal IS NOT NEW.takenLocal OR OLD.workspace IS NOT NEW.workspace OR OLD.size IS NOT NEW.size)) BEGIN
			%s;
			%s;
			END`, au, c.member("OLD"), c.member("NEW"), c.member("NEW"),
				strings.Join(c.removeStatements("OLD"), ";\n"), c.addStatement("NEW")),
		)
	}
	return out
}

// groupedMonths selects, for class c, one row per (workspace, month) of the rows matching `cond` (on alias i): the count,
// and the newest photo as the cover.
func (c class) groupedMonths(cond string) string {
	return fmt.Sprintf(`SELECT workspace, month, '%[1]s' AS cls, n, bytes, id AS cover, takenLocal AS coverKey FROM (
			SELECT i.workspace AS workspace, %[2]s AS month, i.id AS id, ifnull(i.takenLocal, '') AS takenLocal,
				COUNT(*) OVER w AS n, SUM(i.size) OVER w AS bytes, ROW_NUMBER() OVER (w ORDER BY i.takenLocal DESC, i.id DESC) AS rn
			FROM items i WHERE %[3]s
			WINDOW w AS (PARTITION BY i.workspace, %[2]s)
		) WHERE rn = 1`, c.name, monthOf("i"), cond)
}

// BackfillStatements rebuild the table from the items in a few scans.
func BackfillStatements() []string {
	out := append(slices.Clone(photoscope.Statements), "DELETE FROM media_months")
	for _, c := range classes {
		out = append(out, "INSERT INTO media_months (workspace, month, cls, n, bytes, cover, coverKey) "+c.groupedMonths(c.member("i")))
	}
	return out
}

// RebuildWorkspace recounts the months of one workspace from its items. It is for a change of the Photos folders (the
// scope changed under every photo at once, so there is no delta to apply), like Recount, never for a write of a photo.
func RebuildWorkspace(app core.App, workspace string) error {
	p := dbx.Params{"ws": workspace}
	if _, err := app.DB().NewQuery("DELETE FROM media_months WHERE workspace = {:ws}").Bind(p).Execute(); err != nil {
		return fmt.Errorf("clear the month counters: %w", err)
	}
	for _, c := range classes {
		if _, err := app.DB().NewQuery("INSERT INTO media_months (workspace, month, cls, n, bytes, cover, coverKey) " +
			c.groupedMonths(c.member("i")+" AND i.workspace = {:ws} AND i.deleted = ''")).Bind(p).Execute(); err != nil {
			return fmt.Errorf("rebuild the %s month counters: %w", c.name, err)
		}
	}
	return nil
}

// monthTotals is what one month of a subtree holds, per class (index as in `classes`): counts, and the newest photo
// as "takenLocal|id" (ids never contain a bar).
type monthTotals struct {
	Month     string         `db:"month"`
	Photo     int            `db:"photo"`
	Video     int            `db:"video"`
	Screen    int            `db:"screen"`
	PhotoB    int64          `db:"photoBytes"`
	VideoB    int64          `db:"videoBytes"`
	ScreenB   int64          `db:"screenBytes"`
	PhotoTop  sql.NullString `db:"photoTop"`
	VideoTop  sql.NullString `db:"videoTop"`
	ScreenTop sql.NullString `db:"screenTop"`
}

func (m monthTotals) of(i int) (n int, bytes int64, top string) {
	switch i {
	case 0:
		return m.Photo, m.PhotoB, m.PhotoTop.String
	case 1:
		return m.Video, m.VideoB, m.VideoTop.String
	}
	return m.Screen, m.ScreenB, m.ScreenTop.String
}

// scanSubtree counts the photos of a trash root by month and class in one pass over its rows.
func scanSubtree(app core.App, workspace, root, prefix, end string) ([]monthTotals, error) {
	top := func(c class) string {
		return fmt.Sprintf("MAX(CASE WHEN %s THEN ifnull(i.takenLocal, '') || '|' || i.id END)", c.cond("i"))
	}
	count := func(c class) string { return fmt.Sprintf("COALESCE(SUM(%s), 0)", c.cond("i")) }
	size := func(c class) string {
		return fmt.Sprintf("COALESCE(SUM(CASE WHEN %s THEN i.size END), 0)", c.cond("i"))
	}
	var rows []monthTotals
	err := app.DB().NewQuery(fmt.Sprintf(`SELECT %[1]s AS month,
			%[2]s AS photo, %[3]s AS video, %[4]s AS screen, %[5]s AS photoTop, %[6]s AS videoTop, %[7]s AS screenTop,
			%[10]s AS photoBytes, %[11]s AS videoBytes, %[12]s AS screenBytes
		FROM items i WHERE %[8]s AND %[9]s GROUP BY 1`,
		monthOf("i"), count(classes[0]), count(classes[1]), count(classes[2]), top(classes[0]), top(classes[1]), top(classes[2]),
		subtree("i"), visible("i"), size(classes[0]), size(classes[1]), size(classes[2]))).Bind(dbx.Params{"ws": workspace, "root": root, "prefix": prefix, "end": end}).All(&rows)
	return rows, err
}

// subtree is the condition for the rows that went to the trash (or come back) with one root: marked with its id, and
// below it by path. The path range keeps the statement off a scan of the whole table.
func subtree(r string) string {
	return fmt.Sprintf("%[1]s.workspace = {:ws} AND %[1]s.deletedRoot = {:root} AND (%[1]s.id = {:root} OR (%[1]s.path >= {:prefix} AND %[1]s.path < {:end}))", r)
}

// Deposit adds the photos of a trash root that is about to be restored (rows marked `deletedRoot` = root, still
// deleted, with paths already below `prefix`) to the counters. Call it before the restore clears `deleted`.
func Deposit(app core.App, workspace, root, prefix, end string) error {
	months, err := scanSubtree(app, workspace, root, prefix, end)
	if err != nil {
		return fmt.Errorf("count restored photos: %w", err)
	}
	for _, m := range months {
		for i, c := range classes {
			n, bytes, top := m.of(i)
			key, id, ok := strings.Cut(top, "|")
			if n == 0 || !ok {
				continue
			}
			if _, err := app.DB().NewQuery(`INSERT INTO media_months (workspace, month, cls, n, bytes, cover, coverKey) VALUES ({:ws}, {:month}, {:cls}, {:n}, {:bytes}, {:id}, {:key})
				ON CONFLICT (workspace, month, cls) DO UPDATE SET
					n = n + excluded.n,
					bytes = bytes + excluded.bytes,
					cover = CASE WHEN (excluded.coverKey, excluded.cover) > (coverKey, cover) THEN excluded.cover ELSE cover END,
					coverKey = CASE WHEN (excluded.coverKey, excluded.cover) > (coverKey, cover) THEN excluded.coverKey ELSE coverKey END`).
				Bind(dbx.Params{"ws": workspace, "month": m.Month, "cls": c.name, "n": n, "bytes": bytes, "id": id, "key": key}).Execute(); err != nil {
				return fmt.Errorf("add restored photos to the month counters: %w", err)
			}
		}
	}
	return nil
}

// Withdraw takes the photos of a trashed subtree (rows marked `deletedRoot` = root, now deleted, below `prefix`) out
// of the counters, drops months that became empty, and gives a month whose cover went to the trash its next newest photo.
func Withdraw(app core.App, workspace, root, prefix, end string) error {
	months, err := scanSubtree(app, workspace, root, prefix, end)
	if err != nil {
		return fmt.Errorf("count trashed photos: %w", err)
	}
	for _, m := range months {
		for i, c := range classes {
			if n, bytes, _ := m.of(i); n > 0 {
				if _, err := app.DB().NewQuery("UPDATE media_months SET n = n - {:n}, bytes = bytes - {:bytes} WHERE workspace = {:ws} AND month = {:month} AND cls = {:cls}").
					Bind(dbx.Params{"ws": workspace, "month": m.Month, "cls": c.name, "n": n, "bytes": bytes}).Execute(); err != nil {
					return fmt.Errorf("take trashed photos out of the month counters: %w", err)
				}
			}
		}
	}
	if len(months) == 0 {
		return nil
	}
	params := dbx.Params{"ws": workspace}
	if _, err := app.DB().NewQuery("DELETE FROM media_months WHERE workspace = {:ws} AND n <= 0").Bind(params).Execute(); err != nil {
		return fmt.Errorf("drop empty months: %w", err)
	}
	for _, c := range classes {
		if _, err := app.DB().NewQuery("UPDATE media_months SET (cover, coverKey) = " + c.coverSeek() + ` WHERE workspace = {:ws} AND cls = '` + c.name + `'
			AND EXISTS (SELECT 1 FROM items g WHERE g.id = media_months.cover AND g.deleted != '')`).Bind(params).Execute(); err != nil {
			return fmt.Errorf("pick new month covers: %w", err)
		}
	}
	return nil
}
