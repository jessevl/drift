// @file report.go
// @description The import report: what was read, what was created, and everything that changed or went wrong on the way, rendered as Markdown.
// Used by: run.go, command.go.
//
// The report is deterministic: lists are sorted and nothing random (ids of new records, times) is printed, so importing
// the same source twice gives the same text.
package importer

import (
	"fmt"
	"sort"
	"strings"
)

// Report collects the outcome of one import.
type Report struct {
	SourceWorkspace string
	Workspace       string
	DryRun          bool

	// Source counts, by what the Planneer data held.
	Notes, Collections, TaskBoards, DailyNotes int
	Tasks                                      int
	WhiteboardBlocks                           int
	ImageFiles, AttachmentFiles, Covers        int

	// Created counts, by Drift type.
	Pages, PageFolders, TaskLists, Whiteboards, TaskRows int
	Assets                                               int

	Renamed     []string
	Moved       []string
	IDChanges   []string
	Conversions map[string]int
	Skipped     []string
	Failed      []string
	Unresolved  []string
	// Inboxed lists tasks whose list does not exist as a task list; they went to Tasks/Inbox.dtasks.
	Inboxed []string
	// Unreferenced lists attachments of a page that no block points at; they are not imported.
	Unreferenced []string
}

func newReport() *Report { return &Report{Conversions: map[string]int{}} }

func (r *Report) convert(what string) { r.Conversions[what]++ }

func (r *Report) rename(kind, from, to, why string) {
	r.Renamed = append(r.Renamed, fmt.Sprintf("%s %q -> %q (%s)", kind, from, to, why))
}

func (r *Report) failed(what, why string) {
	r.Failed = append(r.Failed, fmt.Sprintf("%s: %s", what, why))
}

// Failures is the number of items that could not be imported.
func (r *Report) Failures() int { return len(r.Failed) }

// Markdown renders the report.
func (r *Report) Markdown() string {
	var b strings.Builder
	title := "Planneer import report"
	if r.DryRun {
		title += " (dry run: nothing was written)"
	}
	fmt.Fprintf(&b, "# %s\n\n", title)
	fmt.Fprintf(&b, "Source workspace: %s\n\nDrift workspace: %s\n\n", r.SourceWorkspace, r.Workspace)

	b.WriteString("## Counts\n\n")
	b.WriteString("| What | Count |\n| --- | --- |\n")
	row := func(label string, n int) { fmt.Fprintf(&b, "| %s | %d |\n", label, n) }
	row("Source: notes", r.Notes)
	row("Source: collections", r.Collections)
	row("Source: task boards", r.TaskBoards)
	row("Source: daily notes", r.DailyNotes)
	row("Source: tasks", r.Tasks)
	row("Source: whiteboard blocks", r.WhiteboardBlocks)
	row("Source: image files", r.ImageFiles)
	row("Source: attachment files", r.AttachmentFiles)
	row("Source: covers (images)", r.Covers)
	row("Created: pages", r.Pages)
	row("Created: page folders (pages with subpages)", r.PageFolders)
	row("Created: task lists (.dtasks, Inbox excluded)", r.TaskLists)
	row("Created: whiteboards (.dboard)", r.Whiteboards)
	row("Created: tasks", r.TaskRows)
	row("Created: inline assets (distinct files)", r.Assets)
	b.WriteString("\n")

	section := func(title string, lines []string) {
		fmt.Fprintf(&b, "## %s (%d)\n\n", title, len(lines))
		if len(lines) == 0 {
			b.WriteString("None.\n\n")
			return
		}
		sorted := append([]string(nil), lines...)
		sort.Strings(sorted)
		for _, l := range sorted {
			fmt.Fprintf(&b, "- %s\n", l)
		}
		b.WriteString("\n")
	}
	section("Renamed", r.Renamed)
	section("Moved next to their page folder", r.Moved)
	section("Changed ids", r.IDChanges)

	conv := make([]string, 0, len(r.Conversions))
	for what, n := range r.Conversions {
		conv = append(conv, fmt.Sprintf("%s: %d", what, n))
	}
	section("Conversions", conv)
	section("Tasks put in the Inbox", r.Inboxed)
	section("Skipped", r.Skipped)
	section("Attachments no block uses (not imported)", r.Unreferenced)
	section("Unresolved links", r.Unresolved)
	section("Failed", r.Failed)
	return b.String()
}
