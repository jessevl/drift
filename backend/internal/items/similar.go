// @file similar.go
// @description Same-photo and similar-photo groups: re-encoded, resized or converted copies of one picture ("same photo": perceptual hash within 4 bits and the same aspect ratio) and near-identical shots of one moment ("similar": within 10 bits, taken within 60 seconds of each other in local time, same camera when both have one).
// Used by: GET /api/duplicates?kind=same|similar (browse_routes.go, similar_routes.go) and the Duplicates view. Contract in docs/api/items.md.
//
// Only photos in the Photos folders are grouped, as on the timeline: scans and documents in the rest of Drive are never offered for trashing here.
//
// Groups are computed on request and paged, so nothing is stored that can go stale; the only stored fact is the user's
// "not duplicates" (`dupe_dismissed`). Same photo walks the timeline index newest first; each unseen photo is expanded to
// its connected component through the band table (`media_phash`, one seek per band) and the candidates are verified
// with the real Hamming distance. A component is reported at its newest member, so resuming from a cursor skips
// components that were reported earlier. Similar cuts the timeline into runs where neighbours are at most 60 s apart and
// groups within each run, so a group never straddles a page.
package items

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"math/bits"
	"sort"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/photoscope"
)

// Thresholds of the two kinds.
const (
	samePhotoDistance = 4
	similarDistance   = 10
	similarWindow     = 60 * time.Second
	aspectTolerance   = 0.01
	// videoDurationTolerance is how far apart (seconds) two videos' lengths may be for "same photo".
	videoDurationTolerance = 0.5
	// seedBudget bounds the photos looked at by one request; a short page then carries a cursor to continue.
	seedBudget         = 20000
	candidateLimit     = 2000
	maxPhotoGroupItems = 200
)

// photoRow is what the grouping reads about one hashed photo.
type photoRow struct {
	ID      string  `db:"id"`
	Phash   int64   `db:"phash"`
	Local   string  `db:"takenLocal"`
	Mime    string  `db:"mime"`
	Meta    string  `db:"meta"`
	Size    float64 `db:"size"`
	Created string  `db:"created"`
	SHA     string  `db:"sha"`

	width, height float64
	camera        string
	at            time.Time
	// video and duration (seconds, 0 when unknown) come from the mime and `meta.duration`: a video is only ever grouped
	// with videos, and the same video has the same length.
	video    bool
	duration float64
}

const photoColumns = `i.id AS id, i.phash AS phash, COALESCE(i.takenLocal, '') AS takenLocal, i.mime AS mime, COALESCE(CAST(i.meta AS TEXT), '') AS meta,
	i.size AS size, i.created AS created, COALESCE(b.sha256, '') AS sha`
const photoJoins = ` LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob`

// blobKey names the stored bytes of the photo; a file with no known blob counts as its own.
func (p *photoRow) blobKey() string {
	if p.SHA == "" {
		return "item:" + p.ID
	}
	return p.SHA
}

// prepare parses the fields the rules compare.
func (p *photoRow) prepare() {
	var m struct {
		Width    float64 `json:"width"`
		Height   float64 `json:"height"`
		Duration float64 `json:"duration"`
		Exif     struct {
			Camera string `json:"camera"`
		} `json:"exif"`
	}
	_ = json.Unmarshal([]byte(p.Meta), &m)
	p.width, p.height, p.camera = m.Width, m.Height, strings.TrimSpace(m.Exif.Camera)
	p.at, _ = time.Parse(dbTimeLayout, p.Local)
	p.video, p.duration = strings.HasPrefix(p.Mime, "video/"), m.Duration
}

// sameKind keeps videos with videos and pictures with pictures.
func sameKind(a, b *photoRow) bool { return a.video == b.video }

// sameLength is true for two pictures, and for two videos whose durations differ by at most half a second (an unknown
// duration does not rule a pair out).
func sameLength(a, b *photoRow) bool {
	if !a.video || a.duration <= 0 || b.duration <= 0 {
		return true
	}
	return math.Abs(a.duration-b.duration) <= videoDurationTolerance
}

func hamming(a, b int64) int { return bits.OnesCount64(uint64(a) ^ uint64(b)) }

// sameAspect is true when the aspect ratios agree within 1% (or when one is unknown).
func sameAspect(a, b *photoRow) bool {
	if a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0 {
		return true
	}
	ra, rb := a.width/a.height, b.width/b.height
	return math.Abs(ra-rb)/math.Max(ra, rb) <= aspectTolerance
}

// pairKey orders a pair so (a, b) and (b, a) are the same key.
func pairKey(a, b string) [2]string {
	if a > b {
		a, b = b, a
	}
	return [2]string{a, b}
}

func loadDismissed(app core.App, workspace string) (map[[2]string]bool, error) {
	var rows []struct {
		A string `db:"a"`
		B string `db:"b"`
	}
	if err := app.DB().NewQuery("SELECT a, b FROM dupe_dismissed WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).All(&rows); err != nil {
		return nil, err
	}
	out := make(map[[2]string]bool, len(rows))
	for _, r := range rows {
		out[pairKey(r.A, r.B)] = true
	}
	return out, nil
}

// PhotoGroup is a set of photos that look alike.
type PhotoGroup struct {
	// ID is the newest member's id, which names the group in a cursor and in "not duplicates".
	ID   string `json:"id"`
	Kind string `json:"kind"`
	// Suggested is the member to keep (see suggest).
	Suggested string     `json:"suggested"`
	Count     int        `json:"count"`
	Bytes     float64    `json:"bytes"` // what trashing everything but the suggested copy frees
	Items     []ListItem `json:"items"`
	// Facts are per member, in the order of Items: what the tile shows next to the name.
	Facts []PhotoFacts `json:"facts"`
}

// PhotoGroupPage is one page of groups.
type PhotoGroupPage struct {
	Groups     []PhotoGroup `json:"groups"`
	NextCursor *string      `json:"nextCursor"`
}

func encodePosition(key, id string) *string {
	raw, _ := json.Marshal(cursorData{Key: key, ID: id})
	s := base64.RawURLEncoding.EncodeToString(raw)
	return &s
}

func decodePosition(cursor string) (key, id string, err error) {
	if cursor == "" {
		return "", "", nil
	}
	raw, derr := base64.RawURLEncoding.DecodeString(cursor)
	var c cursorData
	if derr != nil || json.Unmarshal(raw, &c) != nil || c.ID == "" {
		return "", "", errInvalid("Invalid cursor")
	}
	return c.Key, c.ID, nil
}

// seedRows reads hashed photos newest first after a position, straight off the timeline index.
func seedRows(app core.App, workspace, key, id string, limit int) ([]photoRow, error) {
	where := `i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = '' AND i.phash IS NOT NULL AND ` + photoscope.Condition("i")
	params := dbx.Params{"ws": workspace, "limit": limit}
	if id != "" {
		where += " AND (i.takenLocal, i.id) < ({:key}, {:after})"
		params["key"], params["after"] = key, id
	}
	var rows []photoRow
	err := app.DB().NewQuery("SELECT " + photoColumns + " FROM items i" + photoJoins + " WHERE " + where + " ORDER BY i.takenLocal DESC, i.id DESC LIMIT {:limit}").Bind(params).All(&rows)
	for i := range rows {
		rows[i].prepare()
	}
	return rows, err
}

// bandCandidates returns the live hashed photos that share at least one band with the item.
func bandCandidates(app core.App, id string) ([]photoRow, error) {
	var rows []photoRow
	err := app.DB().NewQuery(`SELECT ` + photoColumns + ` FROM media_phash p1
		JOIN media_phash p2 ON p2.workspace = p1.workspace AND p2.band = p1.band AND p2.value = p1.value
		JOIN items i ON i.id = p2.item` + photoJoins + `
		WHERE p1.item = {:id} AND p2.item != {:id} AND i.deleted = '' AND i.type = 'file' AND i.phash IS NOT NULL AND ` + photoscope.Condition("i") + `
		LIMIT {:limit}`).Bind(dbx.Params{"id": id, "limit": candidateLimit}).All(&rows)
	for i := range rows {
		rows[i].prepare()
	}
	return rows, err
}

// SamePhotoGroups returns a page of "same photo" groups, newest first.
func SamePhotoGroups(app core.App, workspace, cursor string, n int) (*PhotoGroupPage, error) {
	key, id, err := decodePosition(cursor)
	if err != nil {
		return nil, err
	}
	dismissed, err := loadDismissed(app, workspace)
	if err != nil {
		return nil, err
	}
	page := &PhotoGroupPage{Groups: []PhotoGroup{}}
	seen := map[string]bool{}
	looked := 0
	for {
		seeds, err := seedRows(app, workspace, key, id, 500)
		if err != nil {
			return nil, err
		}
		for _, seed := range seeds {
			if looked >= seedBudget {
				page.NextCursor = encodePosition(key, id)
				return page, nil
			}
			key, id = seed.Local, seed.ID
			looked++
			if seen[seed.ID] {
				continue
			}
			comp, err := expandSame(app, seed, dismissed)
			if err != nil {
				return nil, err
			}
			for _, m := range comp {
				seen[m.ID] = true
			}
			if len(comp) >= 2 && newestOf(comp) == seed.ID && distinctBlobs(comp) >= 2 {
				g, err := buildGroup(app, "same", comp)
				if err != nil {
					return nil, err
				}
				page.Groups = append(page.Groups, *g)
				if len(page.Groups) == n {
					page.NextCursor = encodePosition(key, id)
					return page, nil
				}
			}
		}
		if len(seeds) < 500 {
			return page, nil
		}
	}
}

// expandSame is the connected component of a photo under the same-photo rule.
func expandSame(app core.App, seed photoRow, dismissed map[[2]string]bool) ([]photoRow, error) {
	comp := map[string]photoRow{seed.ID: seed}
	queue := []photoRow{seed}
	for len(queue) > 0 && len(comp) < maxGroupItems {
		cur := queue[0]
		queue = queue[1:]
		cands, err := bandCandidates(app, cur.ID)
		if err != nil {
			return nil, err
		}
		for i := range cands {
			c := &cands[i]
			if _, in := comp[c.ID]; in || hamming(cur.Phash, c.Phash) > samePhotoDistance || !sameKind(&cur, c) || !sameLength(&cur, c) || !sameAspect(&cur, c) || dismissed[pairKey(cur.ID, c.ID)] {
				continue
			}
			comp[c.ID] = *c
			queue = append(queue, *c)
		}
	}
	out := make([]photoRow, 0, len(comp))
	for _, r := range comp {
		out = append(out, r)
	}
	sortNewestFirst(out)
	return out, nil
}

func sortNewestFirst(rows []photoRow) {
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Local != rows[j].Local {
			return rows[i].Local > rows[j].Local
		}
		return rows[i].ID > rows[j].ID
	})
}

func newestOf(rows []photoRow) string { return rows[0].ID } // rows are sorted newest first

func distinctBlobs(rows []photoRow) int {
	seen := map[string]bool{}
	for _, r := range rows {
		seen[r.blobKey()] = true
	}
	return len(seen)
}

// SimilarGroups returns a page of "similar" groups (shots of one moment), newest first.
func SimilarGroups(app core.App, workspace, cursor string, n int) (*PhotoGroupPage, error) {
	key, id, err := decodePosition(cursor)
	if err != nil {
		return nil, err
	}
	dismissed, err := loadDismissed(app, workspace)
	if err != nil {
		return nil, err
	}
	page := &PhotoGroupPage{Groups: []PhotoGroup{}}
	var run []photoRow
	closeRun := func() error {
		for _, comp := range similarComponents(run, dismissed) {
			g, err := buildGroup(app, "similar", comp)
			if err != nil {
				return err
			}
			page.Groups = append(page.Groups, *g)
		}
		return nil
	}
	looked := 0
	for {
		rows, err := seedRows(app, workspace, key, id, 1000)
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			if len(run) > 0 && (run[len(run)-1].at.Sub(r.at) > similarWindow || r.at.IsZero()) {
				if err := closeRun(); err != nil {
					return nil, err
				}
				last := run[len(run)-1]
				run = nil
				if len(page.Groups) >= n || looked >= seedBudget {
					page.NextCursor = encodePosition(last.Local, last.ID)
					return page, nil
				}
			}
			run = append(run, r)
			looked++
			key, id = r.Local, r.ID
		}
		if len(rows) < 1000 {
			if err := closeRun(); err != nil {
				return nil, err
			}
			return page, nil
		}
	}
}

// similarComponents groups one run (newest first) by the similar rule.
func similarComponents(run []photoRow, dismissed map[[2]string]bool) [][]photoRow {
	if len(run) < 2 {
		return nil
	}
	parent := make([]int, len(run))
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(i int) int {
		for parent[i] != i {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	for i := range run {
		for j := i + 1; j < len(run) && run[i].at.Sub(run[j].at) <= similarWindow; j++ {
			a, b := &run[i], &run[j]
			if !sameKind(a, b) || hamming(a.Phash, b.Phash) > similarDistance || dismissed[pairKey(a.ID, b.ID)] ||
				(a.camera != "" && b.camera != "" && a.camera != b.camera) {
				continue
			}
			parent[find(j)] = find(i)
		}
	}
	byRoot := map[int][]photoRow{}
	var order []int
	for i := range run {
		r := find(i)
		if _, ok := byRoot[r]; !ok {
			order = append(order, r)
		}
		byRoot[r] = append(byRoot[r], run[i])
	}
	var out [][]photoRow
	for _, r := range order {
		if c := byRoot[r]; len(c) >= 2 && distinctBlobs(c) >= 2 {
			out = append(out, c)
		}
	}
	return out
}

func parseGroupLimit(limit string) (int, error) {
	if limit == "" {
		return defaultDuplicateGroups, nil
	}
	v, err := strconv.Atoi(limit)
	if err != nil || v < 1 {
		return 0, errInvalid("limit must be a positive number")
	}
	return min(v, 100), nil
}
