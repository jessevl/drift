// @file docs.go
// @description Small builders for the page, task list and whiteboard documents of the starter content.
// Based on planneer@a73f6b2:backend/templates/new_user_content.go (the Yoopta block shapes)
//
// Used by: starter.go.
package seed

import (
	"encoding/json"
	"strconv"
)

// run is one piece of text in a block; the flags are Slate marks.
type run struct {
	Text string
	Bold bool
	Code bool
}

type block struct {
	yoopta string // Yoopta block type, e.g. "HeadingOne"
	slate  string // Slate element type, e.g. "heading-one"
	runs   []run
	depth  int
}

func h2(text string) block { return block{"HeadingTwo", "heading-two", []run{{Text: text}}, 0} }
func p(runs ...run) block  { return block{"Paragraph", "paragraph", runs, 0} }
func bullet(runs ...run) block {
	return block{"BulletedList", "bulleted-list", runs, 0}
}
func quote(text string) block { return block{"Blockquote", "blockquote", []run{{Text: text}}, 0} }

func t(text string) run    { return run{Text: text} }
func bold(text string) run { return run{Text: text, Bold: true} }
func code(text string) run { return run{Text: text, Code: true} }

// pageDoc turns blocks into a page document: an object of blocks keyed by id, ordered by meta.order.
func pageDoc(blocks ...block) string {
	doc := make(map[string]any, len(blocks))
	for i, b := range blocks {
		id := "b" + strconv.Itoa(i+1)
		children := make([]map[string]any, 0, len(b.runs))
		for _, r := range b.runs {
			leaf := map[string]any{"text": r.Text}
			if r.Bold {
				leaf["bold"] = true
			}
			if r.Code {
				leaf["code"] = true
			}
			children = append(children, leaf)
		}
		doc[id] = map[string]any{
			"id":   id,
			"type": b.yoopta,
			"value": []map[string]any{{
				"id":       id + "-text",
				"type":     b.slate,
				"children": children,
			}},
			"meta": map[string]any{"order": i, "depth": b.depth},
		}
	}
	return mustJSON(doc)
}

// whiteboardDoc is an Excalidraw scene with a few shapes and labels.
func whiteboardDoc() string {
	element := func(id, kind string, x, y, w, h float64, extra map[string]any) map[string]any {
		e := map[string]any{
			"id": id, "type": kind, "x": x, "y": y, "width": w, "height": h, "angle": 0,
			"strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid",
			"strokeWidth": 2, "strokeStyle": "solid", "roughness": 1, "opacity": 100,
			"groupIds": []string{}, "frameId": nil, "roundness": nil, "seed": len(id) * 7919,
			"version": 1, "versionNonce": len(id) * 104729, "isDeleted": false, "boundElements": nil,
			"updated": 1, "link": nil, "locked": false,
		}
		for k, v := range extra {
			e[k] = v
		}
		return e
	}
	text := func(id, content string, x, y float64) map[string]any {
		return element(id, "text", x, y, float64(len(content))*11, 25, map[string]any{
			"text": content, "originalText": content, "fontSize": 20, "fontFamily": 1,
			"textAlign": "left", "verticalAlign": "top", "containerId": nil, "lineHeight": 1.25, "autoResize": true,
		})
	}
	elements := map[string]any{
		"title":  text("title", "Welcome to your whiteboard", 80, 40),
		"idea":   element("idea", "rectangle", 80, 120, 220, 110, map[string]any{"backgroundColor": "#ffe3e0", "roundness": map[string]any{"type": 3}}),
		"idea-t": text("idea-t", "Sketch an idea", 110, 160),
		"next":   element("next", "ellipse", 400, 120, 200, 110, map[string]any{"backgroundColor": "#e8e6f9"}),
		"next-t": text("next-t", "Then refine it", 430, 160),
		"arrow":  element("arrow", "arrow", 305, 175, 90, 0, map[string]any{"points": [][]float64{{0, 0}, {90, 0}}, "endArrowhead": "arrow", "startArrowhead": nil}),
		"tip":    text("tip", "Drag to draw. Everything saves as you go.", 80, 290),
	}
	return mustJSON(map[string]any{"elements": elements, "appState": map[string]any{"viewBackgroundColor": "#ffffff"}, "files": map[string]any{}})
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err) // static content: a failure is a programming error
	}
	return string(b)
}
