// @file mime.go
// @description Content type detection for uploaded files: sniff the first bytes, and let the extension decide when the sniffed type is generic.
// Used by: service.go.
package uploads

import (
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"strings"
)

// extTypes covers common types that a minimal container's mime tables do not know.
var extTypes = map[string]string{
	".md": "text/markdown", ".markdown": "text/markdown", ".csv": "text/csv", ".txt": "text/plain", ".log": "text/plain",
	".yaml": "text/yaml", ".yml": "text/yaml", ".toml": "text/plain", ".ts": "text/plain", ".tsx": "text/plain", ".go": "text/plain",
	".heic": "image/heic", ".heif": "image/heif", ".avif": "image/avif", ".svg": "image/svg+xml", ".tiff": "image/tiff", ".tif": "image/tiff",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska",
	".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".flac": "audio/flac", ".ogg": "audio/ogg",
	".zip": "application/zip", ".pdf": "application/pdf", ".epub": "application/epub+zip", ".cbz": "application/vnd.comicbook+zip",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	".json": "application/json",
	".odt":  "application/vnd.oasis.opendocument.text", ".ods": "application/vnd.oasis.opendocument.spreadsheet", ".odp": "application/vnd.oasis.opendocument.presentation",
	".stl": "model/stl", ".3mf": "application/vnd.ms-package.3dmanufacturing-3dmodel+xml",
	".cr2": "image/x-canon-cr2", ".cr3": "image/x-canon-cr3", ".nef": "image/x-nikon-nef", ".arw": "image/x-sony-arw", ".dng": "image/x-adobe-dng",
	".orf": "image/x-olympus-orf", ".rw2": "image/x-panasonic-rw2", ".raf": "image/x-fuji-raf", ".pef": "image/x-pentax-pef", ".srw": "image/x-samsung-srw",
	".opus": "audio/opus", ".aac": "audio/aac", ".oga": "audio/ogg",
}

// generic reports whether a sniffed type says little: the extension is more specific.
func generic(sniffed string) bool {
	switch strings.ToLower(strings.SplitN(sniffed, ";", 2)[0]) {
	case "application/octet-stream", "text/plain", "text/xml", "application/xml", "application/zip", "text/html":
		return true
	}
	return false
}

// DetectMime returns the content type of the file: the sniffed type of its first 512 bytes, replaced by the
// extension's type when the sniffed one is generic (octet-stream, plain text, zip).
func DetectMime(f *os.File, name string) (string, error) {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	return DetectMimeReader(f, name)
}

// DetectMimeReader is DetectMime for a reader positioned at the start of the content (restores read the stored blob).
func DetectMimeReader(r io.Reader, name string) (string, error) {
	head := make([]byte, 512)
	n, err := io.ReadFull(r, head)
	if err != nil && err != io.ErrUnexpectedEOF && err != io.EOF {
		return "", err
	}
	return mimeFor(http.DetectContentType(head[:n]), name), nil
}

func mimeFor(sniffed, name string) string {
	e := strings.ToLower(path.Ext(name))
	byExt := extTypes[e]
	if byExt == "" {
		byExt = strings.SplitN(mime.TypeByExtension(e), ";", 2)[0]
	}
	if byExt != "" && generic(sniffed) {
		return byExt
	}
	return sniffed
}
