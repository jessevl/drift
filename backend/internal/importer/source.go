// @file source.go
// @description Reads a Planneer pb_data directory (SQLite database plus file storage) read-only into plain Go structs.
// Based on planneer@a73f6b2:backend/migrations/001_initial_schema.go (the pages, tasks and workspaces collections)
//
// The database is opened with mode=ro and nothing in this file can write to it. Columns are read by name from
// `SELECT *`, so a database from before migration 024 (which still has isPinned) and one from after it both load.
// Used by: run.go.
package importer

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	// The pure-Go SQLite driver PocketBase itself uses (CGO_ENABLED=0 keeps working).
	_ "modernc.org/sqlite"
)

// srcWorkspace is a Planneer workspace.
type srcWorkspace struct {
	ID   string
	Name string
}

// srcPage is a Planneer page: a note, a collection, a task board or a daily note.
type srcPage struct {
	ID, Workspace, Parent string
	Title, Content        string
	Order                 float64
	Icon, Color           string
	CoverImage            string
	CoverGradient         string
	CoverAttribution      string
	Images, Files         []string
	ViewMode              string // note, collection, tasks
	ChildrenViewMode      string // list, gallery, board, inline, table
	IsDailyNote           bool
	DailyNoteDate         string
	Tags                  string
	CollectionSortBy      string
	CollectionSortDir     string
	Sections              json.RawMessage
	TasksViewMode         string
	TasksGroupBy          string
	ShowCompletedTasks    bool
	SavedViews            json.RawMessage
	TasksFilterOptions    string
	Created, Updated      string
	IsReadOnly            bool
	SourceOrigin          string
}

// srcTask is a Planneer task.
type srcTask struct {
	ID, Workspace, ParentPage string
	Title, Description        string
	DueDate, Priority         string
	SectionID                 string
	Completed                 bool
	CompletedAt               string
	Subtasks, Recurrence      json.RawMessage
	LinkedItems               json.RawMessage
	CopySubtasksOnRecur       bool
	Order                     float64
	Tag                       string
	Assignee                  string
	RecurringParent           string
	Created, Updated          string
}

// source is an opened Planneer pb_data directory.
type source struct {
	dir        string
	db         *sql.DB
	pagesCol   string // id of the pages collection, the first path element of its stored files
	workspaces []srcWorkspace
	pagesByWS  map[string][]*srcPage
	tasksByWS  map[string][]*srcTask
}

// openSource opens <dir>/data.db read-only and loads every workspace, page and task.
func openSource(dir string) (*source, error) {
	dbPath := filepath.Join(dir, "data.db")
	info, err := os.Stat(dbPath)
	if err != nil {
		return nil, fmt.Errorf("open source: %w (expected a Planneer pb_data directory with data.db)", err)
	}
	if info.IsDir() {
		return nil, fmt.Errorf("open source: %s is a directory", dbPath)
	}

	var db *sql.DB
	// mode=ro never creates or writes a file. If the directory is read-only and the database is in WAL mode, SQLite
	// cannot attach the shared-memory file; immutable=1 then reads the main file as it is.
	for _, query := range []string{"mode=ro&_pragma=query_only(1)", "mode=ro&immutable=1"} {
		candidate, oerr := sql.Open("sqlite", "file:"+filepath.ToSlash(dbPath)+"?"+query)
		if oerr != nil {
			err = oerr
			continue
		}
		if perr := candidate.Ping(); perr == nil {
			var n int
			if qerr := candidate.QueryRow("SELECT COUNT(*) FROM sqlite_master").Scan(&n); qerr == nil {
				db, err = candidate, nil
				break
			} else {
				err = qerr
			}
		} else {
			err = perr
		}
		candidate.Close()
	}
	if db == nil {
		return nil, fmt.Errorf("open source database: %w", err)
	}
	db.SetMaxOpenConns(1)

	s := &source{dir: dir, db: db, pagesByWS: map[string][]*srcPage{}, tasksByWS: map[string][]*srcTask{}}
	if err := s.load(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *source) close() { s.db.Close() }

// rows reads every row of a query as a map from column name to value.
func (s *source) rows(query string, args ...any) ([]map[string]any, error) {
	rs, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rs.Close()
	cols, err := rs.Columns()
	if err != nil {
		return nil, err
	}
	var out []map[string]any
	for rs.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rs.Scan(ptrs...); err != nil {
			return nil, err
		}
		row := make(map[string]any, len(cols))
		for i, c := range cols {
			row[c] = vals[i]
		}
		out = append(out, row)
	}
	return out, rs.Err()
}

func (s *source) load() error {
	var id sql.NullString
	err := s.db.QueryRow("SELECT id FROM _collections WHERE name = 'pages'").Scan(&id)
	if err != nil {
		return fmt.Errorf("this does not look like a Planneer database (no pages collection): %w", err)
	}
	s.pagesCol = id.String

	wsRows, err := s.rows("SELECT * FROM workspaces ORDER BY created, id")
	if err != nil {
		return fmt.Errorf("read workspaces: %w", err)
	}
	for _, r := range wsRows {
		s.workspaces = append(s.workspaces, srcWorkspace{ID: str(r["id"]), Name: str(r["name"])})
	}

	pageRows, err := s.rows("SELECT * FROM pages")
	if err != nil {
		return fmt.Errorf("read pages: %w", err)
	}
	for _, r := range pageRows {
		p := pageFromRow(r)
		s.pagesByWS[p.Workspace] = append(s.pagesByWS[p.Workspace], p)
	}
	taskRows, err := s.rows("SELECT * FROM tasks")
	if err != nil {
		return fmt.Errorf("read tasks: %w", err)
	}
	for _, r := range taskRows {
		t := taskFromRow(r)
		s.tasksByWS[t.Workspace] = append(s.tasksByWS[t.Workspace], t)
	}
	for _, ps := range s.pagesByWS {
		sort.Slice(ps, func(i, j int) bool { return ps[i].ID < ps[j].ID })
	}
	for _, ts := range s.tasksByWS {
		sort.Slice(ts, func(i, j int) bool { return ts[i].ID < ts[j].ID })
	}
	return nil
}

// workspace finds the source workspace by id or name; empty selects the only one.
func (s *source) workspace(want string) (srcWorkspace, error) {
	if want == "" {
		switch len(s.workspaces) {
		case 0:
			return srcWorkspace{}, errors.New("the source database has no workspaces")
		case 1:
			return s.workspaces[0], nil
		}
		names := make([]string, 0, len(s.workspaces))
		for _, w := range s.workspaces {
			names = append(names, fmt.Sprintf("%q (%s, %d pages)", w.Name, w.ID, len(s.pagesByWS[w.ID])))
		}
		return srcWorkspace{}, fmt.Errorf("the source has %d workspaces; choose one with --source-workspace: %s", len(s.workspaces), strings.Join(names, ", "))
	}
	for _, w := range s.workspaces {
		if w.ID == want || strings.EqualFold(w.Name, want) {
			return w, nil
		}
	}
	return srcWorkspace{}, fmt.Errorf("no workspace %q in the source", want)
}

// filePath is where PocketBase kept a file of a page: storage/<collection id>/<record id>/<filename>.
func (s *source) filePath(pageID, filename string) string {
	if filename == "" || filename != filepath.Base(filename) || pageID == "" || strings.ContainsAny(pageID, `/\`) {
		return ""
	}
	return filepath.Join(s.dir, "storage", s.pagesCol, pageID, filename)
}

func str(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case []byte:
		return string(x)
	case int64:
		return fmt.Sprintf("%d", x)
	case float64:
		return fmt.Sprintf("%g", x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	}
	return fmt.Sprint(v)
}

func num(v any) float64 {
	switch x := v.(type) {
	case int64:
		return float64(x)
	case float64:
		return x
	case string:
		var f float64
		_, _ = fmt.Sscanf(x, "%g", &f)
		return f
	}
	return 0
}

func truthy(v any) bool {
	switch x := v.(type) {
	case int64:
		return x != 0
	case float64:
		return x != 0
	case bool:
		return x
	case string:
		return x == "1" || x == "true"
	}
	return false
}

// rawJSON returns the stored JSON value, or nil when the column is empty or null.
func rawJSON(v any) json.RawMessage {
	s := strings.TrimSpace(str(v))
	if s == "" || s == "null" {
		return nil
	}
	return json.RawMessage(s)
}

// fileList reads a PocketBase file field: a JSON array for multi-file fields, a bare name for single ones.
func fileList(v any) []string {
	s := strings.TrimSpace(str(v))
	if s == "" || s == "null" || s == "[]" {
		return nil
	}
	if strings.HasPrefix(s, "[") {
		var names []string
		if json.Unmarshal([]byte(s), &names) == nil {
			return names
		}
	}
	return []string{s}
}

func pageFromRow(r map[string]any) *srcPage {
	p := &srcPage{
		ID: str(r["id"]), Workspace: str(r["workspace"]), Parent: str(r["parentId"]),
		Title: str(r["title"]), Content: str(r["content"]), Order: num(r["order"]),
		Icon: str(r["icon"]), Color: str(r["color"]),
		CoverImage: str(r["coverImage"]), CoverGradient: str(r["coverGradient"]), CoverAttribution: str(r["coverAttribution"]),
		Images: fileList(r["images"]), Files: fileList(r["files"]),
		ViewMode: str(r["viewMode"]), ChildrenViewMode: str(r["childrenViewMode"]),
		IsDailyNote: truthy(r["isDailyNote"]), DailyNoteDate: str(r["dailyNoteDate"]),
		Tags: str(r["tags"]), CollectionSortBy: str(r["collectionSortBy"]), CollectionSortDir: str(r["collectionSortDirection"]),
		Sections: rawJSON(r["sections"]), TasksViewMode: str(r["tasksViewMode"]), TasksGroupBy: str(r["tasksGroupBy"]),
		ShowCompletedTasks: truthy(r["showCompletedTasks"]), SavedViews: rawJSON(r["savedViews"]),
		TasksFilterOptions: str(r["tasksFilterOptions"]),
		Created:            str(r["created"]), Updated: str(r["updated"]),
		IsReadOnly: truthy(r["isReadOnly"]), SourceOrigin: str(r["sourceOrigin"]),
	}
	return p
}

func taskFromRow(r map[string]any) *srcTask {
	return &srcTask{
		ID: str(r["id"]), Workspace: str(r["workspace"]), ParentPage: str(r["parentPageId"]),
		Title: str(r["title"]), Description: str(r["description"]),
		DueDate: str(r["dueDate"]), Priority: str(r["priority"]), SectionID: str(r["sectionId"]),
		Completed: truthy(r["completed"]), CompletedAt: str(r["completedAt"]),
		Subtasks: rawJSON(r["subtasks"]), Recurrence: rawJSON(r["recurrence"]), LinkedItems: rawJSON(r["linkedItems"]),
		CopySubtasksOnRecur: truthy(r["copySubtasksOnRecur"]), Order: num(r["order"]), Tag: str(r["tag"]),
		Assignee: str(r["assignee"]), RecurringParent: str(r["recurringParentId"]),
		Created: str(r["created"]), Updated: str(r["updated"]),
	}
}
