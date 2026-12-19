// @file grouphook.go
// @description Index upkeep on a base's document change: queues the hot index of a field the moment a view starts grouping by it and the chart index of a chart or a pivot the moment it is saved, and drops the indexes of a field that is deleted or changes type.
// Used by: RegisterHooks.
//
// The headers of a grouped grid are asked for on every open, and the unindexed grouped scan reads every row's JSON (362 ms
// at 100k rows, budget 300 ms). A chart is drawn on every open of its view or dashboard. Queuing the index when the view
// is saved means it exists before the first request instead of after the third. Both save paths (the keyed document
// patch and the generic item update) end in a record update, so one hook covers them.
package bases

import (
	"encoding/json"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

// viewGroupFields lists the first group field of every view in a document text.
func viewGroupFields(raw string) map[string]bool {
	out := map[string]bool{}
	d, err := ParseDoc(strings.TrimSpace(raw))
	if err != nil {
		return out
	}
	for _, v := range d.Views {
		var view struct {
			Groups []struct {
				Field string `json:"field"`
			} `json:"groups"`
		}
		if json.Unmarshal(v, &view) == nil && len(view.Groups) > 0 && view.Groups[0].Field != "" {
			out[view.Groups[0].Field] = true
		}
	}
	return out
}

// storedChart is the part of a chart's stored settings (frontend chartSpec.ts) that decides its aggregate shape.
type storedChart struct {
	Type string `json:"type"`
	X    struct {
		Field  string `json:"field"`
		Bucket string `json:"bucket"`
	} `json:"x"`
	Y struct {
		Agg   string `json:"agg"`
		Field string `json:"field"`
	} `json:"y"`
	GroupBy struct {
		Field string `json:"field"`
	} `json:"groupBy"`
}

// shape is the groups and measure a chart asks the aggregate for, as buildAggregateRequest builds them; false for a
// scatter (points, not groups) or an incomplete chart.
func (c storedChart) shape() ([]GroupSpec, []Measure, bool) {
	if c.Type == "scatter" {
		return nil, nil, false
	}
	var groups []GroupSpec
	if c.Type != "number" {
		if c.X.Field == "" {
			return nil, nil, false
		}
		bucket := c.X.Bucket
		if bucket == "" {
			bucket = "month"
		}
		groups = append(groups, GroupSpec{Field: c.X.Field, Bucket: bucket})
		if c.GroupBy.Field != "" && c.Type != "donut" {
			groups = append(groups, GroupSpec{Field: c.GroupBy.Field})
		}
	}
	m := Measure{Agg: "count"}
	if c.Y.Agg != "" && c.Y.Agg != "count" && c.Y.Field != "" {
		m = Measure{Agg: c.Y.Agg, Field: c.Y.Field}
	}
	return groups, []Measure{m}, true
}

// viewCharts lists the charts of a document: chart views and the chart blocks of dashboards.
func viewCharts(d *Doc) []storedChart {
	var out []storedChart
	for _, v := range d.Views {
		var view struct {
			Type   string `json:"type"`
			Config struct {
				Chart  json.RawMessage `json:"chart"`
				Blocks []struct {
					Kind string          `json:"kind"`
					Spec json.RawMessage `json:"spec"`
				} `json:"blocks"`
			} `json:"config"`
		}
		if json.Unmarshal(v, &view) != nil {
			continue
		}
		var raws []json.RawMessage
		switch view.Type {
		case "chart":
			raws = append(raws, view.Config.Chart)
		case "dashboard":
			for _, b := range view.Config.Blocks {
				if b.Kind == "chart" {
					raws = append(raws, b.Spec)
				}
			}
		}
		for _, raw := range raws {
			var c storedChart
			if len(raw) > 0 && json.Unmarshal(raw, &c) == nil {
				out = append(out, c)
			}
		}
	}
	return out
}

// storedPivot is the part of a pivot's stored settings (frontend pivotSpec.ts) that decides its aggregate shape.
type storedPivot struct {
	Rows     []GroupSpec `json:"rows"`
	Cols     []GroupSpec `json:"cols"`
	Measures []Measure   `json:"measures"`
}

// shape is the groups (rows first) and measures a pivot asks for, with the defaults the endpoint fills in.
func (p storedPivot) shape(d *Doc) ([]GroupSpec, []Measure) {
	groups := append(append([]GroupSpec{}, p.Rows...), p.Cols...)
	for i := range groups {
		if fd, ok := d.field(groups[i].Field); ok && dateKey(d, fd) && groups[i].Bucket == "" {
			groups[i].Bucket = "month"
		}
	}
	if len(p.Measures) == 0 {
		return groups, []Measure{{Agg: "count"}}
	}
	return groups, p.Measures
}

// viewPivots lists a document's pivots: pivot views and the pivot blocks of dashboards.
func viewPivots(d *Doc) []storedPivot {
	var out []storedPivot
	for _, v := range d.Views {
		var view struct {
			Type   string `json:"type"`
			Config struct {
				Pivot  json.RawMessage `json:"pivot"`
				Blocks []struct {
					Kind string          `json:"kind"`
					Spec json.RawMessage `json:"spec"`
				} `json:"blocks"`
			} `json:"config"`
		}
		if json.Unmarshal(v, &view) != nil {
			continue
		}
		var raws []json.RawMessage
		switch view.Type {
		case "pivot":
			raws = append(raws, view.Config.Pivot)
		case "dashboard":
			for _, b := range view.Config.Blocks {
				if b.Kind == "pivot" {
					raws = append(raws, b.Spec)
				}
			}
		}
		for _, raw := range raws {
			var p storedPivot
			if len(raw) == 0 || json.Unmarshal(raw, &p) != nil || len(p.Rows)+len(p.Cols) == 0 {
				continue
			}
			out = append(out, p)
		}
	}
	return out
}

// queueChartIndexes queues the chart index of every chart and pivot of a big base that has none yet.
func queueChartIndexes(app core.App, b *Base) {
	if b.RowCount < hotThreshold {
		return
	}
	hot := hotFields(app, b.ID)
	seen := map[string]bool{}
	type shape struct {
		groups   []GroupSpec
		measures []Measure
	}
	var shapes []shape
	for _, c := range viewCharts(b.Doc) {
		if groups, measures, ok := c.shape(); ok {
			shapes = append(shapes, shape{groups, measures})
		}
	}
	for _, p := range viewPivots(b.Doc) {
		groups, measures := p.shape(b.Doc)
		shapes = append(shapes, shape{groups, measures})
	}
	for _, sh := range shapes {
		spec, ok := chartSpecOf(b, sh.groups, sh.measures)
		if !ok || seen[spec.String()] {
			continue
		}
		seen[spec.String()] = true
		if field, ok := hotServes(b, spec); ok {
			noteGroupUse(app, b, field)
			continue
		}
		if _, exists := coveringIndexFor(app, b, hot, spec); !exists {
			recordUse(app, b.ID, chartTarget(spec), 1)
		}
	}
}

// changedFields lists the fields of the old document that are gone, deleted or of another type in the new one.
func changedFields(before, after *Doc) []string {
	var out []string
	for id, f := range before.Fields {
		if f.Deleted {
			continue
		}
		g, ok := after.Fields[id]
		if !ok || g.Deleted || g.Type != f.Type {
			out = append(out, id)
		}
	}
	return out
}

func registerGroupFieldHook(app core.App) {
	app.OnRecordAfterUpdateSuccess("items").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("type") != types.TypeBase {
			return e.Next()
		}
		raw, oldRaw := e.Record.GetString("doc"), e.Record.Original().GetString("doc")
		if raw == oldRaw {
			return e.Next()
		}
		if before, err := ParseDoc(strings.TrimSpace(oldRaw)); err == nil {
			if after, err := ParseDoc(strings.TrimSpace(raw)); err == nil {
				for _, f := range changedFields(before, after) {
					if err := dropFieldIndexes(e.App, e.Record.Id, f); err != nil {
						e.App.Logger().Warn("drop the indexes of a field", "base", e.Record.Id, "field", f, "error", err)
					}
				}
			}
		}
		b, err := LoadBase(e.App.DB(), e.Record.Id)
		if err != nil {
			return e.Next()
		}
		after := viewGroupFields(raw)
		before := viewGroupFields(oldRaw)
		for f := range after {
			if !before[f] {
				noteGroupUse(e.App, b, f)
			}
		}
		queueChartIndexes(e.App, b)
		return e.Next()
	})
}
