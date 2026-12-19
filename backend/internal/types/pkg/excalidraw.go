// @file excalidraw.go
// @description Converts an Excalidraw scene file (.excalidraw) into a whiteboard document plus its image assets.
// Used by: uploads and the importer.
package pkg

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"

	"drift/internal/types"
)

// maxExcalidrawBytes bounds the scene file, which embeds images as base64 (4/3 of their size) plus the drawing.
const maxExcalidrawBytes = MaxUncompressed/3*4 + MaxDocBytes

// extByMime maps the image types Excalidraw produces to file extensions.
var extByMime = map[string]string{
	"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
	"image/svg+xml": "svg", "image/bmp": "bmp", "image/avif": "avif",
}

type excalidrawScene struct {
	Type     string                       `json:"type"`
	Elements []json.RawMessage            `json:"elements"`
	AppState json.RawMessage              `json:"appState"`
	Files    map[string]excalidrawFileRaw `json:"files"`
}

type excalidrawFileRaw struct {
	MimeType string          `json:"mimeType"`
	DataURL  string          `json:"dataURL"`
	Created  json.RawMessage `json:"created"`
}

// ImportExcalidraw reads an Excalidraw scene and returns a whiteboard package: elements keyed by id (in drawing
// order), the app state, and one asset per distinct image, referenced from files as "asset:<sha256>".
func ImportExcalidraw(r io.Reader) (*Package, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxExcalidrawBytes+1))
	if err != nil {
		return nil, fmt.Errorf("pkg: read scene: %w", err)
	}
	if int64(len(data)) > maxExcalidrawBytes {
		return nil, fmt.Errorf("%w: scene file", ErrTooLarge)
	}

	var scene excalidrawScene
	if err := json.Unmarshal(data, &scene); err != nil {
		return nil, fmt.Errorf("%w: not a JSON scene: %v", ErrInvalidDoc, err)
	}
	if scene.Type != "" && scene.Type != "excalidraw" {
		return nil, fmt.Errorf("%w: scene type %q", ErrUnsupportedFormat, scene.Type)
	}
	if scene.Elements == nil {
		return nil, fmt.Errorf("%w: scene has no elements array", ErrInvalidDoc)
	}

	elements, err := buildElements(scene.Elements)
	if err != nil {
		return nil, err
	}
	files, assets, err := buildFiles(scene.Files)
	if err != nil {
		return nil, err
	}
	appState := bytes.TrimSpace(scene.AppState)
	if len(appState) == 0 || bytes.Equal(appState, []byte("null")) {
		appState = []byte("{}")
	}

	var doc bytes.Buffer
	doc.WriteString(`{"elements":`)
	doc.Write(elements)
	doc.WriteString(`,"appState":`)
	doc.Write(appState)
	doc.WriteString(`,"files":`)
	doc.Write(files)
	doc.WriteString(`}`)

	if doc.Len() > MaxDocBytes {
		return nil, fmt.Errorf("%w: whiteboard document is %d bytes", ErrTooLarge, doc.Len())
	}
	if err := ValidateDoc(types.TypeWhiteboard, doc.Bytes()); err != nil {
		return nil, err
	}
	return &Package{Type: types.TypeWhiteboard, Meta: json.RawMessage(`{}`), Doc: doc.Bytes(), Assets: assets}, nil
}

// buildElements turns the element array into an object keyed by id, keeping the array (z-)order in the output.
func buildElements(raw []json.RawMessage) ([]byte, error) {
	var out bytes.Buffer
	out.WriteByte('{')
	seen := make(map[string]bool, len(raw))
	for i, el := range raw {
		var head struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(el, &head); err != nil || head.ID == "" {
			return nil, fmt.Errorf("%w: element %d has no id", ErrInvalidDoc, i)
		}
		if seen[head.ID] {
			return nil, fmt.Errorf("%w: duplicate element id %q", ErrInvalidDoc, head.ID)
		}
		seen[head.ID] = true

		key, _ := json.Marshal(head.ID)
		if i > 0 {
			out.WriteByte(',')
		}
		out.Write(key)
		out.WriteByte(':')
		out.Write(el)
	}
	out.WriteByte('}')
	return out.Bytes(), nil
}

// buildFiles decodes the embedded images, deduplicates them by content, and rewrites files to asset references.
func buildFiles(in map[string]excalidrawFileRaw) ([]byte, []Asset, error) {
	ids := make([]string, 0, len(in))
	for id := range in {
		ids = append(ids, id)
	}
	sort.Strings(ids)

	type fileRef struct {
		MimeType string          `json:"mimeType"`
		Asset    string          `json:"asset"`
		Created  json.RawMessage `json:"created,omitempty"`
	}
	refs := make(map[string]fileRef, len(in))
	bySHA := map[string]Asset{}
	var total int64

	for _, id := range ids {
		f := in[id]
		body, mimeType, err := decodeDataURL(f.DataURL)
		if err != nil {
			return nil, nil, fmt.Errorf("%w: file %q: %v", ErrInvalidDoc, id, err)
		}
		if f.MimeType != "" {
			mimeType = f.MimeType
		}
		sha := hashHex(body)
		if _, ok := bySHA[sha]; !ok {
			if len(bySHA) >= MaxAssets {
				return nil, nil, fmt.Errorf("%w: more than %d images", ErrTooManyAssets, MaxAssets)
			}
			if total += int64(len(body)); total > MaxUncompressed {
				return nil, nil, fmt.Errorf("%w: images exceed %d bytes", ErrTooLarge, MaxUncompressed)
			}
			ext := extByMime[mimeType]
			if ext == "" {
				ext = "bin"
			}
			content := body
			bySHA[sha] = Asset{
				SHA256: sha, Ext: ext, Mime: mimeType, Size: int64(len(content)),
				open: func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(content)), nil },
			}
		}
		created := bytes.TrimSpace(f.Created)
		if bytes.Equal(created, []byte("null")) {
			created = nil
		}
		refs[id] = fileRef{MimeType: mimeType, Asset: "asset:" + sha, Created: created}
	}

	encoded, err := json.Marshal(refs) // map keys are sorted, so the output is deterministic
	if err != nil {
		return nil, nil, fmt.Errorf("pkg: encode files: %w", err)
	}
	assets := make([]Asset, 0, len(bySHA))
	for _, a := range bySHA {
		assets = append(assets, a)
	}
	sortAssets(assets)
	return encoded, assets, nil
}

// decodeDataURL parses "data:<mime>;base64,<payload>".
func decodeDataURL(u string) ([]byte, string, error) {
	rest, ok := strings.CutPrefix(u, "data:")
	if !ok {
		return nil, "", fmt.Errorf("not a data URL")
	}
	meta, payload, ok := strings.Cut(rest, ",")
	if !ok {
		return nil, "", fmt.Errorf("malformed data URL")
	}
	mimeType, encoding, _ := strings.Cut(meta, ";")
	if encoding != "base64" {
		return nil, "", fmt.Errorf("only base64 data URLs are supported")
	}
	body, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		return nil, "", fmt.Errorf("invalid base64: %v", err)
	}
	if len(body) == 0 {
		return nil, "", fmt.Errorf("empty image")
	}
	return body, mimeType, nil
}
