// @file listing_filter.go
// @description Filters of a folder listing (types, extensions, glyph kinds, modified-by, modified range, tags) and the view shapes that decide which columns a listing sends.
// Used by: ListChildren, CountChildren and the trash listing (listing.go, listing_counts.go, trashlist.go).
//
// A page folder is one page in a listing: the drive shows `Budget.dpages` (or `Budget.dpage` while it holds only its
// index) and never its subpages, so every filter sees the folder row as that page. `types=page` finds it, `types=folder`
// does not, and an extension filter compares against the extension the row is shown with.
package items

import (
	"net/url"
	"regexp"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// ListFilters narrows a listing. Empty fields filter nothing.
type ListFilters struct {
	Exts          []string // extensions with the dot, lower case: ".pdf", ".dpages"
	Kinds         []string // glyph kinds: folder, page, tasks, whiteboard, pdf, image, ...
	By            []string // user ids (updatedBy)
	ModifiedSince string   // database time; only items updated at or after it
	Tags          []string
}

// Active reports whether any filter is set.
func (f ListFilters) Active() bool {
	return len(f.Exts) > 0 || len(f.Kinds) > 0 || len(f.By) > 0 || f.ModifiedSince != "" || len(f.Tags) > 0
}

// Shapes decide which columns a listing carries; the others are sent empty. The client keys its cache by shape.
const (
	// ShapeCompact serves the table and the list: no thumbnails, excerpts, previews or covers.
	ShapeCompact = "compact"
	// ShapeTiles serves the grid: compact plus the thumbnail placeholder and hashes.
	ShapeTiles = "tiles"
	// ShapeFull serves cards and the board: every listing field.
	ShapeFull = "full"
)

// shapeOfView maps a view mode to its shape.
func shapeOfView(view string) (string, bool) {
	switch view {
	case "", "cards", "board":
		return ShapeFull, true
	case "table", "list":
		return ShapeCompact, true
	case "grid":
		return ShapeTiles, true
	}
	return "", false
}

var extPattern = regexp.MustCompile(`^\.?[A-Za-z0-9_+-]{1,16}$`)

// modifiedRanges are the "modified" chips of the toolbar.
var modifiedRanges = map[string]time.Duration{
	"today": 24 * time.Hour,
	"week":  7 * 24 * time.Hour,
	"month": 30 * 24 * time.Hour,
	"year":  365 * 24 * time.Hour,
}

// parseFilters reads the filter parameters of a listing request.
func parseFilters(q url.Values, now time.Time) (ListFilters, error) {
	var f ListFilters
	for _, e := range splitCSV(q.Get("ext")) {
		if !extPattern.MatchString(e) {
			return f, errInvalid("Invalid extension %q", e)
		}
		e = strings.ToLower(e)
		if !strings.HasPrefix(e, ".") {
			e = "." + e
		}
		f.Exts = append(f.Exts, e)
	}
	for _, k := range splitCSV(q.Get("kinds")) {
		if !isKind(k) {
			return f, errInvalid("Unknown kind %q", k)
		}
		f.Kinds = append(f.Kinds, k)
	}
	f.By = splitCSV(q.Get("by"))
	for _, id := range f.By {
		if len(id) > 40 {
			return f, errInvalid("Invalid user id")
		}
	}
	f.Tags = splitCSV(q.Get("tags"))
	if r := q.Get("modified"); r != "" && r != "any" {
		d, ok := modifiedRanges[r]
		if !ok {
			return f, errInvalid("modified must be today, week, month or year")
		}
		f.ModifiedSince = dbTime(now.Add(-d))
	}
	return f, nil
}

// ParseListFilters reads the `kinds`, `by` and `modified` parameters, for endpoints outside listings that filter the same way (search).
func ParseListFilters(q url.Values, now time.Time) (ListFilters, error) { return parseFilters(q, now) }

// SQL returns the filter as conditions over the unqualified columns of one `items` row, binding its values into
// params; "" when no filter is set. Callers that join other tables wrap it in `EXISTS (SELECT 1 FROM items x WHERE
// x.rowid = i.rowid AND ...)`, where the unqualified names can only mean the inner row.
func (f ListFilters) SQL(params dbx.Params) string { return f.where(&clauseBuilder{params: params}) }

func splitCSV(s string) []string {
	var out []string
	for _, part := range strings.Split(s, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}

// --- kinds --------------------------------------------------------------------------------------------------------

// fileFamily describes a family of plain files by MIME type and extension, mirroring frontend/src/items/glyphKinds.ts (the same extension lists; a MIME type or an extension puts a file in a family, so families can overlap, e.g. a text/plain .json file is text and code).
type fileFamily struct {
	mimes  []string // exact MIME types
	likes  []string // LIKE patterns
	prefix string   // MIME prefix such as "image/"
	exts   []string
}

var fileFamilies = map[string]fileFamily{
	"pdf":      {mimes: []string{"application/pdf"}, exts: []string{"pdf"}},
	"image":    {prefix: "image/", exts: []string{"jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "svg", "bmp", "tiff"}},
	"video":    {prefix: "video/", exts: []string{"mp4", "mov", "mkv", "webm", "avi", "m4v"}},
	"audio":    {prefix: "audio/", exts: []string{"mp3", "wav", "flac", "m4a", "ogg", "aac"}},
	"document": {mimes: []string{"application/msword"}, likes: []string{"%wordprocessing%"}, exts: []string{"doc", "docx", "docm", "dot", "dotx", "odt", "pages"}},
	"slides":   {mimes: []string{"application/vnd.ms-powerpoint"}, likes: []string{"%presentation%"}, exts: []string{"ppt", "pptx", "pptm", "odp", "key"}},
	"text":     {mimes: []string{"text/plain", "text/markdown", "application/rtf", "text/rtf"}, exts: []string{"txt", "md", "markdown", "rtf", "log", "tex", "srt", "vtt", "ics", "vcf", "eml"}},
	"code": {exts: []string{
		"js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "go", "rs", "rb", "java", "kt", "swift", "c", "h", "cpp", "cs", "php", "sh", "sql",
		"lua", "dart", "scala", "r", "vue", "svelte", "bat", "ps1", "ini", "env", "conf", "json", "yaml", "yml", "toml", "xml", "html", "htm", "css", "scss",
	}},
	"sheet":    {mimes: []string{"text/csv", "application/vnd.ms-excel"}, likes: []string{"%spreadsheet%"}, exts: []string{"xls", "xlsx", "ods", "csv", "tsv", "numbers"}},
	"archive":  {mimes: []string{"application/zip"}, likes: []string{"%x-tar%", "%x-7z%", "%gzip%", "%x-rar%"}, exts: []string{"zip", "tar", "gz", "tgz", "rar", "7z", "bz2", "xz"}},
	"shortcut": {exts: []string{"url", "webloc", "lnk"}},
}

var familyOrder = []string{"pdf", "image", "video", "audio", "document", "slides", "text", "sheet", "archive", "code", "shortcut"}

func isKind(k string) bool {
	if k == "other" {
		return true
	}
	if _, ok := fileFamilies[k]; ok {
		return true
	}
	_, ok := types.ByType(k)
	return ok && k != types.TypeFile
}

// likeEscape escapes LIKE wildcards for patterns written with ESCAPE '\'.
func likeEscape(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

// clauseBuilder collects SQL text and its named parameters.
type clauseBuilder struct {
	params dbx.Params
}

func (b *clauseBuilder) bind(prefix string, v any) string {
	key := prefix + itoa(len(b.params))
	b.params[key] = v
	return "{:" + key + "}"
}

// familyClause is the SQL for "this plain file is in the family".
func (b *clauseBuilder) familyClause(name string) string {
	fam := fileFamilies[name]
	var parts []string
	if fam.prefix != "" {
		parts = append(parts, "mime LIKE "+b.bind("fk", fam.prefix+"%"))
	}
	for _, m := range fam.mimes {
		parts = append(parts, "mime = "+b.bind("fk", m))
	}
	for _, l := range fam.likes {
		parts = append(parts, "mime LIKE "+b.bind("fk", l))
	}
	for _, e := range fam.exts {
		parts = append(parts, "name LIKE "+b.bind("fk", "%."+likeEscape(e))+` ESCAPE '\'`)
	}
	return "(" + strings.Join(parts, " OR ") + ")"
}

// kindClause is the SQL for one glyph kind. A page folder is a page; a plain folder is a folder.
func (b *clauseBuilder) kindClause(kind string) string {
	switch kind {
	case types.TypeFolder:
		return "(type = 'folder' AND `index` = '')"
	case types.TypePage:
		return "(type = 'page' OR (type = 'folder' AND `index` != ''))"
	case "other":
		known := make([]string, 0, len(familyOrder))
		for _, f := range familyOrder {
			known = append(known, b.familyClause(f))
		}
		return "(type = 'file' AND NOT (" + strings.Join(known, " OR ") + "))"
	}
	if _, ok := fileFamilies[kind]; ok {
		return "(type = 'file' AND " + b.familyClause(kind) + ")"
	}
	return "(type = " + b.bind("kt", kind) + ")"
}

// extClause is the SQL for one extension. A page folder is compared with the extension its row is shown with.
func (b *clauseBuilder) extClause(ext string) string {
	like := "(type != 'folder' AND name LIKE " + b.bind("ex", "%"+likeEscape(ext)) + ` ESCAPE '\')`
	shown := "(type = 'folder' AND `index` != '' AND (CASE WHEN nativeCount > 1 THEN " + b.bind("ex", types.PageFolderExtension()) +
		" ELSE " + b.bind("ex", pageExtension()) + " END) = " + b.bind("ex", ext) + ")"
	return "(" + like + " OR " + shown + ")"
}

// pageExtension is the extension of a page without subpages.
func pageExtension() string {
	if def, ok := types.ByType(types.TypePage); ok {
		return def.Extension
	}
	return ".dpage"
}

// where returns the SQL conditions of the filters and, separately, of the type selection (the tab pills select a type
// and the counts leave that out), both joined with AND, or "" when there is none.
func (f ListFilters) where(b *clauseBuilder) string {
	var conds []string
	if len(f.Kinds) > 0 {
		parts := make([]string, len(f.Kinds))
		for i, k := range f.Kinds {
			parts[i] = b.kindClause(k)
		}
		conds = append(conds, "("+strings.Join(parts, " OR ")+")")
	}
	if len(f.Exts) > 0 {
		parts := make([]string, len(f.Exts))
		for i, e := range f.Exts {
			parts[i] = b.extClause(e)
		}
		conds = append(conds, "("+strings.Join(parts, " OR ")+")")
	}
	if len(f.By) > 0 {
		in := make([]string, len(f.By))
		for i, id := range f.By {
			in[i] = b.bind("by", id)
		}
		conds = append(conds, "updatedBy IN ("+strings.Join(in, ",")+")")
	}
	if f.ModifiedSince != "" {
		conds = append(conds, "updated >= "+b.bind("since", f.ModifiedSince))
	}
	if len(f.Tags) > 0 {
		in := make([]string, len(f.Tags))
		for i, tag := range f.Tags {
			in[i] = b.bind("tag", tag)
		}
		conds = append(conds, "EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(items.tags) THEN items.tags ELSE '[]' END) WHERE value IN ("+strings.Join(in, ",")+"))")
	}
	return strings.Join(conds, " AND ")
}

// typeWhere is the SQL for the `types` selection (listed types, see the file comment), or "".
func typeWhere(b *clauseBuilder, selected []string) string {
	if len(selected) == 0 {
		return ""
	}
	parts := make([]string, len(selected))
	for i, t := range selected {
		parts[i] = b.kindClause(t)
	}
	return "(" + strings.Join(parts, " OR ") + ")"
}

// selectsFolders reports whether a type selection can match a plain folder row (page folders list with the files).
func selectsFolders(selected []string) bool {
	return len(selected) == 0 || contains(selected, types.TypeFolder)
}

// selectsNonFolders reports whether a type selection can match anything but a folder row.
func selectsNonFolders(selected []string) bool {
	if len(selected) == 0 {
		return true
	}
	for _, t := range selected {
		if t != types.TypeFolder {
			return true
		}
	}
	return false
}
