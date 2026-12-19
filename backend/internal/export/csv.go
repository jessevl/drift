// @file csv.go
// @description Tasks as CSV, one row per task with its task list's name.
// Ported from planneer@a73f6b2:backend/export.go (buildTasksCSV, escapeCSV, formatSubtasks)
//
// Spreadsheet programs run cells that start with = + - or @ as formulas, so such values get a leading apostrophe.
// Used by: the workspace export.
package export

import (
	"fmt"
	"strings"
)

// TaskRow is a task as the CSV shows it.
type TaskRow struct {
	Title       string
	Description string
	DueDate     string
	Priority    string
	List        string // name of the task list
	Completed   bool
	CompletedAt string
	Subtasks    []any // decoded JSON array of {title, completed}
}

const csvHeader = "Title,Description,Due Date,Priority,Task List,Completed,Completed At,Subtasks\n"

// TasksCSV renders the rows with a header line.
func TasksCSV(rows []TaskRow) string {
	var sb strings.Builder
	sb.WriteString(csvHeader)
	for _, t := range rows {
		completed := "No"
		if t.Completed {
			completed = "Yes"
		}
		fmt.Fprintf(&sb, "%s,%s,%s,%s,%s,%s,%s,%s\n",
			escapeCSV(t.Title), escapeCSV(t.Description), escapeCSV(t.DueDate), escapeCSV(t.Priority),
			escapeCSV(t.List), completed, escapeCSV(t.CompletedAt), escapeCSV(formatSubtasks(t.Subtasks)))
	}
	return sb.String()
}

// escapeCSV quotes a value when needed and defuses spreadsheet formulas.
func escapeCSV(value string) string {
	if value != "" && strings.ContainsRune("=+-@\t\r", rune(value[0])) {
		value = "'" + value
	}
	if strings.ContainsAny(value, ",\"\n\r") {
		return `"` + strings.ReplaceAll(value, `"`, `""`) + `"`
	}
	return value
}

func formatSubtasks(subtasks []any) string {
	var parts []string
	for _, s := range subtasks {
		if sm, ok := s.(map[string]any); ok {
			check := "☐"
			if completed, _ := sm["completed"].(bool); completed {
				check = "☑"
			}
			title, _ := sm["title"].(string)
			parts = append(parts, check+" "+title)
		}
	}
	return strings.Join(parts, "; ")
}
