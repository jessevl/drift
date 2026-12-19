// @file convert.go
// @description Turns a Planneer page body (a Yoopta block map) into a Drift page document: attachments become asset:<sha> references, internal and task links point at the new ids, Excalidraw blocks become whiteboard items with an ItemEmbed in place, and blocks the editor no longer has are converted or reported.
// Based on planneer@a73f6b2:frontend/src/plugins/yoopta (the block and element shapes)
//
// The walk works on generic JSON so that blocks of any type, including ones this code has never heard of, keep their
// content. Numbers are decoded as json.Number so integers do not become floats.
// Used by: plan.go.
package importer

import (
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strings"

	"drift/internal/types/pkg"
)

// knownBlocks are the block types the Drift editor has a plugin for (lower case).
var knownBlocks = map[string]bool{
	"paragraph": true, "headingone": true, "headingtwo": true, "headingthree": true, "blockquote": true, "callout": true,
	"divider": true, "bulletedlist": true, "numberedlist": true, "todolist": true, "advancedtable": true,
	"tableofcontents": true, "bookmark": true, "pdf": true, "tabs": true, "link": true, "image": true,
	"internallink": true, "itemembed": true,
}

// fileURL matches a link to a file of the pages collection, with or without the server's address.
var fileURL = regexp.MustCompile(`^(?:https?://[^/]+)?/api/files/pages/([a-z0-9]{15})/([^/?#]+)(?:[?#].*)?$`)

// filenameSuffix is the random part PocketBase adds to an uploaded file's name ("photo_ab12cd34ef.png").
var filenameSuffix = regexp.MustCompile(`_[a-z0-9]{10}(\.[A-Za-z0-9]+)?$`)

// board is a whiteboard item the importer will create from an Excalidraw block.
type board struct {
	ID   string
	Name string
	Doc  json.RawMessage
}

// convCtx is what page conversion needs to know about the whole workspace.
type convCtx struct {
	rep      *Report
	src      *source
	assets   *assetSet
	pageIDs  map[string]string // source page id -> item id
	taskList map[string]string // source task id -> id of the list item that holds it
	boardIDs func(seed string) (string, error)
	names    map[string]string // asset hash -> display name for image blocks
}

// pageResult is a converted page.
type pageResult struct {
	Doc      json.RawMessage
	Boards   []*board
	HasText  bool
	UsedRefs map[string]bool // "<page id>/<file name>" for every attachment a block uses
}

type pageConv struct {
	*convCtx
	page   *srcPage
	res    *pageResult
	boards int
}

// convertPage converts the body of a page.
func (c *convCtx) convertPage(p *srcPage) (*pageResult, error) {
	pc := &pageConv{convCtx: c, page: p, res: &pageResult{UsedRefs: map[string]bool{}}}
	content := strings.TrimSpace(p.Content)
	if content == "" || content == "null" {
		pc.res.Doc = json.RawMessage(`{}`)
		return pc.res, nil
	}

	dec := json.NewDecoder(strings.NewReader(content))
	dec.UseNumber()
	var root any
	if err := dec.Decode(&root); err != nil {
		c.rep.failed(fmt.Sprintf("page %q (%s)", p.Title, p.ID), "its content is not valid JSON, so the page was created empty: "+err.Error())
		pc.res.Doc = json.RawMessage(`{}`)
		return pc.res, nil
	}
	blocks, ok := root.(map[string]any)
	if !ok {
		c.rep.failed(fmt.Sprintf("page %q (%s)", p.Title, p.ID), "its content is not a block map, so the page was created empty")
		pc.res.Doc = json.RawMessage(`{}`)
		return pc.res, nil
	}

	keys := make([]string, 0, len(blocks))
	for k := range blocks {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make(map[string]any, len(blocks))
	for _, key := range keys {
		raw := blocks[key]
		if key == "__rowLayout" || isGranularKey(key) {
			out[key] = pc.walk(raw)
			continue
		}
		block, ok := raw.(map[string]any)
		if !ok {
			c.rep.failed(fmt.Sprintf("page %q (%s)", p.Title, p.ID), fmt.Sprintf("block %s is not an object and was dropped", key))
			continue
		}
		kept, keep, err := pc.block(key, block)
		if err != nil {
			return nil, err
		}
		if keep {
			out[key] = kept
		}
	}
	doc, err := json.Marshal(out)
	if err != nil {
		return nil, fmt.Errorf("encode page %s: %w", p.ID, err)
	}
	pc.res.Doc = doc
	pc.res.HasText = hasText(out)
	return pc.res, nil
}

// isGranularKey recognises the extra entries the editor keeps for table rows and metadata.
func isGranularKey(key string) bool {
	return strings.Contains(key, ":row:") || strings.HasSuffix(key, ":meta")
}

// block converts one top-level block. keep is false when the block is removed.
func (pc *pageConv) block(key string, block map[string]any) (any, bool, error) {
	typ, _ := block["type"].(string)
	where := fmt.Sprintf("page %q (%s), block %s", pc.page.Title, pc.page.ID, key)
	if typ == "" {
		pc.rep.failed(where, "the block has no type and was dropped")
		return nil, false, nil
	}
	switch lower := strings.ToLower(typ); {
	case lower == "whiteboard":
		return pc.whiteboard(key, block, where)
	case lower == "scribble":
		pc.rep.Skipped = append(pc.rep.Skipped, where+": scribble drawing (the scribble block is not part of Drift)")
		return nil, false, nil
	case lower == "transcription":
		pc.rep.convert("transcription block -> paragraph with the transcript text (timestamps dropped)")
		return paragraphOf(block, transcriptText(block)), true, nil
	case !knownBlocks[lower]:
		pc.rep.convert(fmt.Sprintf("unsupported %s block -> paragraph with its text", typ))
		return paragraphOf(block, ""), true, nil
	}
	return pc.walk(block), true, nil
}

// transcriptText finds the transcript of a transcription block.
func transcriptText(block map[string]any) string {
	for _, v := range asSlice(block["value"]) {
		if el, ok := v.(map[string]any); ok {
			if props, ok := el["props"].(map[string]any); ok {
				if t, ok := props["transcript"].(string); ok && strings.TrimSpace(t) != "" {
					return t
				}
			}
		}
	}
	return ""
}

// paragraphOf builds a paragraph block that keeps the block's order and depth. With no text given it keeps the text
// of the old block's children.
func paragraphOf(old map[string]any, text string) map[string]any {
	if text == "" {
		var parts []string
		for _, v := range asSlice(old["value"]) {
			if el, ok := v.(map[string]any); ok {
				parts = append(parts, textOfNode(el))
			}
		}
		text = strings.Join(parts, "\n")
	}
	id := "element"
	if vals := asSlice(old["value"]); len(vals) > 0 {
		if el, ok := vals[0].(map[string]any); ok {
			if s, ok := el["id"].(string); ok && s != "" {
				id = s
			}
		}
	}
	meta, ok := old["meta"].(map[string]any)
	if !ok {
		meta = map[string]any{"order": json.Number("0"), "depth": json.Number("0")}
	}
	blockID, _ := old["id"].(string)
	return map[string]any{
		"id":   blockID,
		"type": "Paragraph",
		"meta": meta,
		"value": []any{map[string]any{
			"id": id, "type": "paragraph", "children": []any{map[string]any{"text": text}}, "props": map[string]any{"nodeType": "block"},
		}},
	}
}

func asSlice(v any) []any {
	s, _ := v.([]any)
	return s
}

// textOfNode is the text of a Slate node and everything below it.
func textOfNode(n any) string {
	m, ok := n.(map[string]any)
	if !ok {
		return ""
	}
	if t, ok := m["text"].(string); ok {
		return t
	}
	var b strings.Builder
	for _, c := range asSlice(m["children"]) {
		b.WriteString(textOfNode(c))
	}
	return b.String()
}

// hasText reports whether any block of the document holds visible text.
func hasText(blocks map[string]any) bool {
	for _, b := range blocks {
		m, ok := b.(map[string]any)
		if !ok {
			continue
		}
		for _, v := range asSlice(m["value"]) {
			if strings.TrimSpace(textOfNode(v)) != "" {
				return true
			}
		}
	}
	return false
}

// whiteboard converts an Excalidraw block into a whiteboard item plus an ItemEmbed block.
func (pc *pageConv) whiteboard(key string, block map[string]any, where string) (any, bool, error) {
	pc.rep.WhiteboardBlocks++
	var elem map[string]any
	if vals := asSlice(block["value"]); len(vals) > 0 {
		elem, _ = vals[0].(map[string]any)
	}
	var snapshot string
	if elem != nil {
		if props, ok := elem["props"].(map[string]any); ok {
			snapshot, _ = props["snapshot"].(string)
		}
	}
	snapshot = strings.TrimSpace(snapshot)
	if snapshot == "" || snapshot == "null" {
		pc.rep.Skipped = append(pc.rep.Skipped, where+": empty whiteboard block (nothing was drawn)")
		return nil, false, nil
	}

	scene, err := pkg.ImportExcalidraw(strings.NewReader(snapshot))
	if err != nil {
		pc.rep.failed(where, "the whiteboard could not be converted and was dropped: "+err.Error())
		return nil, false, nil
	}
	var parsed struct {
		Elements map[string]json.RawMessage `json:"elements"`
	}
	if json.Unmarshal(scene.Doc, &parsed) == nil && len(parsed.Elements) == 0 {
		pc.rep.Skipped = append(pc.rep.Skipped, where+": empty whiteboard block (no elements)")
		return nil, false, nil
	}
	for _, a := range scene.Assets {
		rc, err := a.Open()
		if err != nil {
			return nil, false, fmt.Errorf("read scene image of %s: %w", where, err)
		}
		data, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			pc.rep.failed(where, "a scene image could not be read: "+err.Error())
			return nil, false, nil
		}
		pc.assets.addBytes(a.SHA256, data, a.Mime)
	}

	pc.boards++
	id, err := pc.boardIDs(fmt.Sprintf("board:%s:%d", pc.page.ID, pc.boards))
	if err != nil {
		return nil, false, err
	}
	name := pc.page.Title + " whiteboard"
	if pc.boards > 1 {
		name = fmt.Sprintf("%s whiteboard %d", pc.page.Title, pc.boards)
	}
	pc.res.Boards = append(pc.res.Boards, &board{ID: id, Name: name, Doc: scene.Doc})
	pc.rep.convert("Excalidraw block -> whiteboard item (.dboard) with an ItemEmbed block")

	elemID := "element-" + key
	if elem != nil {
		if s, ok := elem["id"].(string); ok && s != "" {
			elemID = s
		}
	}
	meta, ok := block["meta"].(map[string]any)
	if !ok {
		meta = map[string]any{"order": json.Number("0"), "depth": json.Number("0")}
	}
	blockID, _ := block["id"].(string)
	return map[string]any{
		"id": blockID, "type": "ItemEmbed", "meta": meta,
		"value": []any{map[string]any{
			"id": elemID, "type": "item-embed", "children": []any{map[string]any{"text": ""}},
			"props": map[string]any{"nodeType": "void", "itemId": id, "display": "card"},
		}},
	}, true, nil
}

// walk rewrites links and attachment URLs anywhere below v and returns the new value.
func (pc *pageConv) walk(v any) any {
	switch n := v.(type) {
	case string:
		return pc.rewriteURL(n)
	case []any:
		for i := range n {
			n[i] = pc.walk(n[i])
		}
		return n
	case map[string]any:
		typ, _ := n["type"].(string)
		props, _ := n["props"].(map[string]any)
		switch typ {
		case "internal-link":
			if props != nil {
				pc.fixLink(props)
			}
		case "pdf":
			if props != nil {
				if url, ok := props["url"]; ok {
					if _, has := props["src"]; !has {
						props["src"] = url
					}
					delete(props, "url")
				}
			}
		}
		for k, child := range n {
			if typ == "internal-link" && k == "props" {
				continue // already handled; its strings are ids and titles
			}
			n[k] = pc.walk(child)
		}
		if typ == "image" && props != nil {
			pc.fixImage(props)
		}
		return n
	}
	return v
}

// rewriteURL turns a link to a stored file into an asset reference.
func (pc *pageConv) rewriteURL(s string) string {
	m := fileURL.FindStringSubmatch(s)
	if m == nil {
		return s
	}
	pageID, name := m[1], m[2]
	path := pc.src.filePath(pageID, name)
	where := fmt.Sprintf("page %q (%s)", pc.page.Title, pc.page.ID)
	if path == "" {
		pc.rep.failed(where, fmt.Sprintf("file %s has an unusable name; the link was left as it is", name))
		return s
	}
	a, err := pc.assets.addFile(path)
	if err != nil {
		pc.rep.failed(where, fmt.Sprintf("file %s/%s could not be read (%v); the link was left as it is", pageID, name, err))
		return s
	}
	pc.res.UsedRefs[pageID+"/"+name] = true
	pc.names[a.SHA] = cleanFilename(name)
	return "asset:" + a.SHA
}

// cleanFilename drops PocketBase's random suffix.
func cleanFilename(name string) string {
	return filenameSuffix.ReplaceAllString(name, "$1")
}

// fixImage fills the properties the Drift image block keeps for an uploaded image.
func (pc *pageConv) fixImage(props map[string]any) {
	src, _ := props["src"].(string)
	sha, ok := strings.CutPrefix(src, "asset:")
	if !ok {
		return
	}
	a := pc.assets.bySHA[sha]
	if a == nil {
		return
	}
	if _, has := props["width"]; !has && a.Width > 0 {
		props["width"] = json.Number(fmt.Sprint(a.Width))
		props["height"] = json.Number(fmt.Sprint(a.Height))
	}
	props["size"] = json.Number(fmt.Sprint(a.Size))
	if name := pc.names[sha]; name != "" {
		props["name"] = name
	}
	if s, ok := props["srcSet"].(string); !ok || s == "" {
		delete(props, "srcSet")
	}
}

// fixLink points an internal link at the new item id.
func (pc *pageConv) fixLink(props map[string]any) {
	linked, _ := props["linkedId"].(string)
	title, _ := props["title"].(string)
	kind, _ := props["linkType"].(string)
	where := fmt.Sprintf("page %q (%s)", pc.page.Title, pc.page.ID)
	switch {
	case kind == "task":
		if list, ok := pc.taskList[linked]; ok {
			props["linkedId"] = list
			pc.rep.convert("link to a task -> link to the task list that holds it")
		} else {
			pc.rep.Unresolved = append(pc.rep.Unresolved, fmt.Sprintf("%s: link to task %s (%q) has no matching task", where, linked, title))
		}
	default:
		if target, ok := pc.pageIDs[linked]; ok {
			if target != linked {
				props["linkedId"] = target
				pc.rep.convert("internal link rewritten to a changed id")
			}
		} else {
			pc.rep.Unresolved = append(pc.rep.Unresolved, fmt.Sprintf("%s: link to page %s (%q) has no matching page", where, linked, title))
		}
	}
	delete(props, "linkType")
	delete(props, "completed")
	delete(props, "icon")
	if _, ok := props["title"].(string); !ok {
		props["title"] = ""
	}
}

// attachmentRefs lists the files a page has in its images and files fields.
func attachmentRefs(p *srcPage) []string {
	var refs []string
	for _, f := range p.Images {
		refs = append(refs, p.ID+"/"+f)
	}
	for _, f := range p.Files {
		refs = append(refs, p.ID+"/"+f)
	}
	return refs
}
