// @file drive.go
// @description The drive seeder: bulk-inserts a realistic tree of folders, pages, task lists, whiteboards and files with fake blob rows, bypassing every hook.
// Used by: the `drift seed-drive` command (command.go) and the benchmarks (internal/bench).
//
// Hooks are far too slow for a million rows and the seeder knows the tree it builds, so it writes rows with prepared
// statements in batched transactions. It leaves counters at zero and then runs one full recount (items.Recount); the
// full-text insert trigger is dropped while loading and the index is filled with one INSERT ... SELECT afterwards.
// Content is deterministic for a given seed.
package seed

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
)

// Defaults of the seeder flags.
const (
	DefaultItems      = 1_000_000
	DefaultWideFolder = 50_000
	DefaultDepth      = 6
	DefaultBigSubtree = 100_000
	DefaultSeed       = 1
)

// Well-known folder names the benchmarks look up.
const (
	WideFolderName = "Wide folder"
	BigFolderName  = "Archive"
	batchRows      = 20_000
	blobPoolSize   = 2_000
)

// DriveOptions are the seeder's parameters.
type DriveOptions struct {
	Workspace  string // id of an existing workspace
	Items      int    // total items to insert, folders included
	WideFolder int    // children of the "Wide folder"
	Depth      int    // maximum folder depth below the root
	BigSubtree int    // descendants of the "Archive" folder (for the move and delete benchmarks)
	Seed       int64
}

// DriveStats says what was inserted and how long each phase took.
type DriveStats struct {
	Items, Folders, Files, Native int
	Blobs                         int
	Insert, FullText, Recount     time.Duration
	Total                         time.Duration
}

func (o *DriveOptions) normalize() error {
	if o.Workspace == "" {
		return errors.New("a workspace is required")
	}
	if o.Items <= 0 {
		o.Items = DefaultItems
	}
	if o.Depth <= 0 {
		o.Depth = DefaultDepth
	}
	if o.Seed == 0 {
		o.Seed = DefaultSeed
	}
	if o.Items < 30 { // too small for the special folders
		o.WideFolder, o.BigSubtree = 0, 0
	}
	// The special folders must fit: the big subtree gets at most a third of the items, the wide folder what is left of nine tenths.
	if o.BigSubtree < 0 || o.BigSubtree > o.Items/3 {
		o.BigSubtree = min(max(o.BigSubtree, 0), o.Items/3)
	}
	// The wide folder may take most of a small seed (the end-to-end tests want 50,000 children in 56,000 items).
	if limit := o.Items*9/10 - o.BigSubtree; o.WideFolder < 0 || o.WideFolder > limit {
		o.WideFolder = min(max(o.WideFolder, 0), limit)
	}
	return nil
}

// SeedDrive fills the workspace. logf receives progress lines (nil to stay silent).
func SeedDrive(app core.App, opts DriveOptions, logf func(format string, args ...any)) (*DriveStats, error) {
	if err := opts.normalize(); err != nil {
		return nil, err
	}
	if logf == nil {
		logf = func(string, ...any) {}
	}
	started := time.Now()
	if _, err := app.FindRecordById("workspaces", opts.Workspace); err != nil {
		return nil, fmt.Errorf("workspace %s not found: %w", opts.Workspace, err)
	}
	raw, ok := app.NonconcurrentDB().(*dbx.DB)
	if !ok {
		return nil, errors.New("seeding needs a plain database connection")
	}

	var firstRowid int64
	if err := app.DB().NewQuery("SELECT COALESCE(MAX(rowid), 0) FROM items").Row(&firstRowid); err != nil {
		return nil, err
	}

	restore, err := dropInsertTrigger(raw)
	if err != nil {
		return nil, err
	}
	defer func() {
		if rerr := restore(); rerr != nil {
			logf("WARNING: could not recreate the items_fts_ai trigger: %v", rerr)
		}
	}()

	g := &generator{rng: rand.New(rand.NewSource(opts.Seed)), ws: opts.Workspace, opts: opts, logf: logf, db: raw.DB(),
		now: time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)}
	stats := &DriveStats{}
	if err := g.run(stats); err != nil {
		return nil, err
	}
	stats.Insert = time.Since(started)

	step := time.Now()
	logf("indexing names and text ...")
	if err := fillFullText(raw, firstRowid); err != nil {
		return nil, err
	}
	stats.FullText = time.Since(step)

	logf("dating photos and counting blob references ...")
	if err := finishMedia(raw, opts.Workspace, firstRowid, g.now); err != nil {
		return nil, err
	}

	logf("tagging items and seeding tasks ...")
	if err := finishSmart(raw, opts.Workspace, firstRowid, g.now.Format("2006-01-02")); err != nil {
		return nil, err
	}

	step = time.Now()
	logf("recounting folders ...")
	if _, err := items.Recount(app, opts.Workspace); err != nil {
		return nil, err
	}
	stats.Recount = time.Since(step)

	logf("analyzing ...")
	if _, err := raw.NewQuery("ANALYZE items").Execute(); err != nil {
		return nil, err
	}
	stats.Total = time.Since(started)
	return stats, nil
}

// dropInsertTrigger removes the full-text insert trigger and returns the function that recreates it.
func dropInsertTrigger(db *dbx.DB) (restore func() error, err error) {
	var ddl string
	err = db.NewQuery("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'items_fts_ai'").Row(&ddl)
	if errors.Is(err, sql.ErrNoRows) {
		return func() error { return nil }, nil
	}
	if err != nil {
		return nil, err
	}
	if _, err := db.NewQuery("DROP TRIGGER items_fts_ai").Execute(); err != nil {
		return nil, err
	}
	return func() error {
		_, err := db.NewQuery(ddl).Execute()
		return err
	}, nil
}

// fillFullText indexes the rows inserted since firstRowid in both full-text tables.
func fillFullText(db *dbx.DB, firstRowid int64) error {
	params := dbx.Params{"first": firstRowid}
	if _, err := db.NewQuery(`INSERT INTO items_fts(rowid, name, docText, excerpt)
		SELECT rowid, name, docText, excerpt FROM items WHERE rowid > {:first} AND hidden = 0`).Bind(params).Execute(); err != nil {
		return fmt.Errorf("fill items_fts: %w", err)
	}
	if _, err := db.NewQuery(`INSERT INTO items_name_fts(rowid, name)
		SELECT rowid, name FROM items WHERE rowid > {:first} AND hidden = 0`).Bind(params).Execute(); err != nil {
		return fmt.Errorf("fill items_name_fts: %w", err)
	}
	return nil
}

// --- generator --------------------------------------------------------------

type folder struct {
	id        string
	childPath string // the path value of this folder's children
}

type fileKind struct {
	ext, mime      string
	minSize, maxSz int64
	weight         int
}

var fileKinds = []fileKind{
	{"jpg", "image/jpeg", 150 << 10, 6 << 20, 34},
	{"png", "image/png", 40 << 10, 4 << 20, 12},
	{"pdf", "application/pdf", 30 << 10, 5 << 20, 18},
	{"docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 20 << 10, 2 << 20, 8},
	{"xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 10 << 10, 3 << 20, 5},
	{"txt", "text/plain", 1 << 10, 60 << 10, 8},
	{"zip", "application/zip", 100 << 10, 80 << 20, 5},
	{"mp4", "video/mp4", 5 << 20, 300 << 20, 6},
	{"mp3", "audio/mpeg", 2 << 20, 12 << 20, 4},
}

var words = strings.Fields(`Invoice Report Budget Photo Scan Notes Draft Contract Meeting Plan Summary Receipt Design Proposal Backup
	Screenshot Resume Letter Recipe Manual Agenda Forecast Roadmap Survey Timeline Invoice Statement Permit Quote Brief Archive Holiday
	Garden Kitchen Travel Insurance Tax Salary Lease Warranty Prototype Research Interview Workshop Retro Launch Pitch Backlog`)

type blobRef struct {
	id, mime string
	size     int64
}

type generator struct {
	rng  *rand.Rand
	ws   string
	opts DriveOptions
	logf func(string, ...any)
	db   *sql.DB
	now  time.Time

	tx      *sql.Tx
	pending int
	itemSQL *sql.Stmt
	verSQL  *sql.Stmt
	blobs   map[string][]blobRef // by extension
	counter int
	stats   *DriveStats
	total   int
}

const itemInsert = "INSERT INTO items (id, created, updated, workspace, type, parent, name, path, `order`, size, mime, currentVersion, doc, docText, excerpt, nativeCount, lazyCount, deleted, deletedRoot, hidden) " +
	"VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', '', 0)"

const versionInsert = "INSERT INTO file_versions (id, created, item, blob, size, mime) VALUES (?, ?, ?, ?, ?, ?)"

func (g *generator) run(stats *DriveStats) error {
	g.stats = stats
	if err := g.createBlobPool(); err != nil {
		return err
	}
	if err := g.begin(); err != nil {
		return err
	}

	remaining := g.opts.Items
	root := folder{childPath: "/"}

	if g.opts.WideFolder > 0 {
		wide, err := g.addFolder(root, WideFolderName)
		if err != nil {
			return err
		}
		if err := g.fillWide(wide, g.opts.WideFolder); err != nil {
			return err
		}
		remaining -= g.opts.WideFolder + 1
	}
	if g.opts.BigSubtree > 0 {
		big, err := g.addFolder(root, BigFolderName)
		if err != nil {
			return err
		}
		if err := g.fill(big, 1, g.opts.BigSubtree); err != nil {
			return err
		}
		remaining -= g.opts.BigSubtree + 1
	}

	names := []string{"Projects", "Photos", "Documents", "Clients", "Shared", "Backups", "Media", "Finance"}
	for i := 0; remaining > 0; i++ {
		share := max(remaining/max(len(names)-i, 1), 1)
		if i >= len(names) {
			share = remaining
		}
		share = min(share, remaining)
		name := names[i%len(names)]
		if i >= len(names) {
			name = fmt.Sprintf("%s %d", name, i)
		}
		top, err := g.addFolder(root, name)
		if err != nil {
			return err
		}
		if err := g.fill(top, 1, share-1); err != nil {
			return err
		}
		remaining -= share
	}
	return g.commit()
}

func (g *generator) begin() error {
	tx, err := g.db.Begin()
	if err != nil {
		return err
	}
	item, err := tx.Prepare(itemInsert)
	if err != nil {
		tx.Rollback()
		return err
	}
	ver, err := tx.Prepare(versionInsert)
	if err != nil {
		tx.Rollback()
		return err
	}
	g.tx, g.itemSQL, g.verSQL, g.pending = tx, item, ver, 0
	return nil
}

func (g *generator) commit() error {
	if g.tx == nil {
		return nil
	}
	err := g.tx.Commit()
	g.tx = nil
	return err
}

func (g *generator) flushIfFull() error {
	if g.pending < batchRows {
		return nil
	}
	if err := g.commit(); err != nil {
		return err
	}
	g.logf("  %d items ...", g.total)
	return g.begin()
}

func (g *generator) newID() string {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, 15)
	for i := range b {
		b[i] = alphabet[g.rng.Intn(len(alphabet))]
	}
	return string(b)
}

func (g *generator) stamp() string {
	// Spread over the two years before "now", so sorting by updated has something to sort.
	t := g.now.Add(-time.Duration(g.rng.Int63n(int64(2 * 365 * 24 * time.Hour))))
	return t.Format("2006-01-02 15:04:05.000Z")
}

func (g *generator) word() string { return words[g.rng.Intn(len(words))] }

// createBlobPool inserts the blob rows files share: bytes are content-addressed, so many files can point at one blob.
func (g *generator) createBlobPool() error {
	tx, err := g.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare("INSERT INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)")
	if err != nil {
		return err
	}
	g.blobs = map[string][]blobRef{}
	total := 0
	for _, k := range fileKinds {
		total += k.weight
	}
	for _, k := range fileKinds {
		n := max(blobPoolSize*k.weight/total, 1)
		for i := 0; i < n; i++ {
			sum := sha256.Sum256([]byte(fmt.Sprintf("drift-seed-%d-%s-%d-%s", g.opts.Seed, k.ext, i, g.ws)))
			sha := hex.EncodeToString(sum[:])
			size := k.minSize + g.rng.Int63n(k.maxSz-k.minSize)
			ref := blobRef{id: g.newID(), mime: k.mime, size: size}
			stamp := g.stamp()
			if _, err := stmt.Exec(ref.id, stamp, stamp, g.ws, sha, size, k.mime, "blobs/"+sha[:2]+"/"+sha); err != nil {
				return fmt.Errorf("insert blob: %w", err)
			}
			g.blobs[k.ext] = append(g.blobs[k.ext], ref)
			g.stats.Blobs++
		}
	}
	return tx.Commit()
}

func (g *generator) insert(id, itemType, parent, name, path string, size int64, mime, version, doc, docText string) error {
	stamp := g.stamp()
	_, err := g.itemSQL.Exec(id, stamp, stamp, g.ws, itemType, parent, name, path, g.counter, size, mime, version, nullable(doc), docText, excerptOf(docText))
	if err != nil {
		return fmt.Errorf("insert %s %q: %w", itemType, name, err)
	}
	g.counter++
	g.pending++
	g.total++
	g.stats.Items++
	return g.flushIfFull()
}

// nullable keeps the doc column NULL for items that have none, as PocketBase does.
func nullable(doc string) any {
	if doc == "" {
		return nil
	}
	return doc
}

func excerptOf(text string) string {
	if len(text) > 120 {
		return text[:120]
	}
	return text
}

func (g *generator) addFolder(parent folder, name string) (folder, error) {
	id := g.newID()
	if err := g.insert(id, "folder", parent.id, name, parent.childPath, 0, "", "", "", ""); err != nil {
		return folder{}, err
	}
	g.stats.Folders++
	return folder{id: id, childPath: parent.childPath + id + "/"}, nil
}

func (g *generator) pickKind() fileKind {
	total := 0
	for _, k := range fileKinds {
		total += k.weight
	}
	n := g.rng.Intn(total)
	for _, k := range fileKinds {
		if n -= k.weight; n < 0 {
			return k
		}
	}
	return fileKinds[0]
}

func (g *generator) addFile(parent folder, name string, k fileKind) error {
	pool := g.blobs[k.ext]
	blob := pool[g.rng.Intn(len(pool))]
	id, version := g.newID(), g.newID()
	if err := g.insert(id, "file", parent.id, name, parent.childPath, blob.size, blob.mime, version, "", ""); err != nil {
		return err
	}
	if _, err := g.verSQL.Exec(version, g.stamp(), id, blob.id, blob.size, blob.mime); err != nil {
		return fmt.Errorf("insert version: %w", err)
	}
	g.stats.Files++
	return nil
}

func (g *generator) addPage(parent folder, name string) error {
	text := fmt.Sprintf("%s %s %s %s notes about the %s plan and the %s review", g.word(), g.word(), g.word(), g.word(), g.word(), g.word())
	doc := mustJSON(map[string]any{
		"b1": map[string]any{"id": "b1", "type": "Paragraph", "value": []map[string]any{{"id": "b1t", "type": "paragraph", "children": []map[string]any{{"text": text}}}}, "meta": map[string]any{"order": 0, "depth": 0}},
	})
	if err := g.insert(g.newID(), "page", parent.id, name, parent.childPath, int64(len(doc)), "", "", doc, text); err != nil {
		return err
	}
	g.stats.Native++
	return nil
}

func (g *generator) addOther(parent folder, name, itemType, doc string) error {
	if err := g.insert(g.newID(), itemType, parent.id, name, parent.childPath, int64(len(doc)), "", "", doc, ""); err != nil {
		return err
	}
	g.stats.Native++
	return nil
}

// leaf adds one file, page, task list or whiteboard with a realistic, unique name.
func (g *generator) leaf(parent folder) error {
	n := g.rng.Intn(100)
	seq := g.counter
	switch {
	case n < 66:
		k := g.pickKind()
		return g.addFile(parent, g.fileName(k, seq), k)
	case n < 90:
		return g.addPage(parent, fmt.Sprintf("%s %s %d.dpage", g.word(), g.word(), seq))
	case n < 95:
		return g.addOther(parent, fmt.Sprintf("%s list %d.dtasks", g.word(), seq), "tasks", `{"sections":[],"viewSettings":{}}`)
	default:
		return g.addOther(parent, fmt.Sprintf("%s board %d.dboard", g.word(), seq), "whiteboard", `{"elements":{},"appState":{},"files":{}}`)
	}
}

func (g *generator) fileName(k fileKind, seq int) string {
	switch k.ext {
	case "jpg", "png":
		if g.rng.Intn(2) == 0 {
			return fmt.Sprintf("IMG_%06d.%s", seq, k.ext)
		}
	case "mp4":
		return fmt.Sprintf("VID_%06d.%s", seq, k.ext)
	}
	return fmt.Sprintf("%s %d-%06d.%s", g.word(), 2020+g.rng.Intn(7), seq, k.ext)
}

// fillWide fills the wide folder: mostly photos and documents, a few empty subfolders and pages.
func (g *generator) fillWide(wide folder, n int) error {
	for i := 0; i < n; i++ {
		switch r := g.rng.Intn(100); {
		case r < 4:
			if _, err := g.addFolder(wide, fmt.Sprintf("%s %d", g.word(), g.counter)); err != nil {
				return err
			}
		case r < 10:
			if err := g.addPage(wide, fmt.Sprintf("%s %s %d.dpage", g.word(), g.word(), g.counter)); err != nil {
				return err
			}
		default:
			k := g.pickKind()
			if err := g.addFile(wide, g.fileName(k, g.counter), k); err != nil {
				return err
			}
		}
	}
	return nil
}

// fill adds exactly budget items below the folder: some direct leaves, and the rest in subfolders, down to Depth.
func (g *generator) fill(parent folder, depth, budget int) error {
	if budget <= 0 {
		return nil
	}
	if depth >= g.opts.Depth || budget <= 40 {
		for i := 0; i < budget; i++ {
			if err := g.leaf(parent); err != nil {
				return err
			}
		}
		return nil
	}

	leaves := min(budget/3, 10+g.rng.Intn(190))
	for i := 0; i < leaves; i++ {
		if err := g.leaf(parent); err != nil {
			return err
		}
	}
	rest := budget - leaves
	k := 2 + g.rng.Intn(6)
	for i := 0; i < k && rest > 0; i++ {
		share := rest / (k - i)
		if i == k-1 || share < 1 {
			share = rest
		}
		sub, err := g.addFolder(parent, fmt.Sprintf("%s %d", g.word(), g.counter))
		if err != nil {
			return err
		}
		if err := g.fill(sub, depth+1, share-1); err != nil {
			return err
		}
		rest -= share
	}
	return nil
}

// finishMedia gives the seeded photos and videos capture dates spread over the three years before `now`, and the
// shared blobs their real reference counts (the bulk insert wrote 1 for each). Both are single statements derived from
// the row id, so the same seed gives the same dates without disturbing the random sequence that builds the tree.
func finishMedia(db *dbx.DB, workspace string, firstRowid int64, now time.Time) error {
	if _, err := db.NewQuery(`UPDATE items SET takenAt = strftime('%Y-%m-%d %H:%M:%f', julianday({:now}) - ((rowid * 2654435761) % 1095 + (rowid % 1440) / 1440.0)) || 'Z'
		WHERE workspace = {:ws} AND rowid > {:first} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%')`).
		Bind(dbx.Params{"now": now.Format("2006-01-02 15:04:05"), "ws": workspace, "first": firstRowid}).Execute(); err != nil {
		return fmt.Errorf("date seeded media: %w", err)
	}
	if _, err := db.NewQuery(`UPDATE blobs SET refCount = (SELECT COUNT(*) FROM file_versions v WHERE v.blob = blobs.id) WHERE workspace = {:ws}`).
		Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
		return fmt.Errorf("count blob references: %w", err)
	}
	return nil
}
