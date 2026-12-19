// @file viewdoc.go
// @description Maps Planneer's view fields onto Drift's: a task board's sections and view settings become the document of a .dtasks item, and a collection's children view becomes the viewSettings of its page folder.
// Based on planneer@a73f6b2:frontend/src/types/view.ts and types/savedView.ts, and the Drift shapes in frontend/src/features/tasks/viewConfig.ts and items/viewSettings.ts
// Used by: plan.go.
package importer

import (
	"encoding/json"
	"fmt"
	"strings"
)

// tasksDoc builds the document of a task list from a Planneer task board.
func tasksDoc(p *srcPage, rep *Report) (json.RawMessage, error) {
	sections := json.RawMessage(`[]`)
	if len(p.Sections) > 0 {
		var arr []json.RawMessage
		if json.Unmarshal(p.Sections, &arr) == nil {
			sections = p.Sections
		} else {
			rep.failed(fmt.Sprintf("task board %q (%s)", p.Title, p.ID), "its sections are not a list and were dropped")
		}
	}

	settings := map[string]any{}
	switch p.TasksViewMode {
	case "list", "table":
		settings["mode"] = p.TasksViewMode
	case "kanban":
		settings["mode"] = "board"
		rep.convert("task view kanban -> board")
	}
	if g := groupByOf(p.TasksGroupBy); g != "" {
		settings["groupBy"] = g
	}
	settings["showCompleted"] = p.ShowCompletedTasks
	if f := filtersOf(p.TasksFilterOptions); f != nil {
		settings["filters"] = f
	}
	if views := savedViewsOf(p.SavedViews, rep); len(views) > 0 {
		settings["savedViews"] = views
	}
	doc, err := json.Marshal(map[string]any{"sections": sections, "viewSettings": settings})
	if err != nil {
		return nil, fmt.Errorf("encode task list %s: %w", p.ID, err)
	}
	return doc, nil
}

// groupByOf maps Planneer's grouping to Drift's. The empty string means "leave the default".
func groupByOf(g string) string {
	switch g {
	case "date", "priority", "section", "tag", "none":
		return g
	case "parentPage", "taskPage":
		return "list"
	}
	return ""
}

// filtersOf reads the filter options Planneer kept as a JSON string.
func filtersOf(raw string) map[string]any {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return nil
	}
	var f struct {
		Priorities    []string `json:"priorities"`
		Tags          []string `json:"tags"`
		DueDateFilter string   `json:"dueDateFilter"`
	}
	if json.Unmarshal([]byte(raw), &f) != nil {
		return nil
	}
	return filtersMap(f.Priorities, f.Tags, f.DueDateFilter)
}

func filtersMap(priorities, tags []string, due string) map[string]any {
	if priorities == nil {
		priorities = []string{}
	}
	if tags == nil {
		tags = []string{}
	}
	if due == "" {
		due = "all"
	}
	return map[string]any{"priorities": priorities, "tags": tags, "dueDateFilter": due}
}

// savedViewsOf converts the saved views embedded in a Planneer page.
func savedViewsOf(raw json.RawMessage, rep *Report) []map[string]any {
	if len(raw) == 0 {
		return nil
	}
	var in []struct {
		ID     string `json:"id"`
		Name   string `json:"name"`
		Order  int    `json:"order"`
		Config struct {
			ViewMode      string `json:"viewMode"`
			GroupBy       string `json:"groupBy"`
			ShowCompleted bool   `json:"showCompleted"`
			SortBy        string `json:"sortBy"`
			SortDirection string `json:"sortDirection"`
			FilterOptions *struct {
				Priorities    []string `json:"priorities"`
				Tags          []string `json:"tags"`
				DueDateFilter string   `json:"dueDateFilter"`
			} `json:"filterOptions"`
		} `json:"config"`
	}
	if json.Unmarshal(raw, &in) != nil {
		return nil
	}
	var out []map[string]any
	for _, v := range in {
		if v.ID == "" || v.Name == "" {
			continue
		}
		view := map[string]any{"showCompleted": v.Config.ShowCompleted}
		switch v.Config.ViewMode {
		case "list", "table":
			view["mode"] = v.Config.ViewMode
		case "kanban":
			view["mode"] = "board"
		}
		if g := groupByOf(v.Config.GroupBy); g != "" {
			view["groupBy"] = g
		}
		switch v.Config.SortBy {
		case "date", "priority", "title", "created", "tag":
			view["sortBy"] = v.Config.SortBy
		}
		if v.Config.SortDirection == "asc" || v.Config.SortDirection == "desc" {
			view["sortDirection"] = v.Config.SortDirection
		}
		if fo := v.Config.FilterOptions; fo != nil {
			view["filters"] = filtersMap(fo.Priorities, fo.Tags, fo.DueDateFilter)
		}
		out = append(out, map[string]any{"id": v.ID, "name": v.Name, "order": v.Order, "view": view})
		rep.convert("saved view of a task board kept")
	}
	return out
}

// childrenSettings builds the viewSettings of a page folder from the page's children view.
func childrenSettings(p *srcPage, rep *Report) map[string]any {
	settings := map[string]any{}
	switch p.ChildrenViewMode {
	case "gallery":
		settings["mode"] = "grid"
	case "table":
		settings["mode"] = "table"
	case "inline", "list":
		settings["mode"] = "list"
	case "board":
		// A folder has no board mode; a Planneer board becomes a table.
		settings["mode"] = "table"
	}
	if p.ViewMode == "collection" {
		settings["indexPlacement"] = "below"
	}
	switch p.CollectionSortBy {
	case "title":
		settings["sort"] = map[string]any{"by": "name", "dir": dirOf(p.CollectionSortDir)}
	case "updated":
		settings["sort"] = map[string]any{"by": "updated", "dir": dirOf(p.CollectionSortDir)}
	case "created":
		settings["sort"] = map[string]any{"by": "updated", "dir": dirOf(p.CollectionSortDir)}
		rep.convert("collection sorted by created -> sorted by modified (Drift has no created sort)")
	}
	return settings
}

func dirOf(d string) string {
	if d == "desc" {
		return "desc"
	}
	return "asc"
}
