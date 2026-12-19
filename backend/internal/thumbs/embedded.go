// @file embedded.go
// @description Thumbnails that are not rendered but found inside the file: the preview image Office and OpenDocument files carry (docProps/thumbnail.jpeg, Thumbnails/thumbnail.png), the thumbnail of a 3MF model, the cover of an EPUB, the embedded JPEG of a camera raw and the cover art of audio. Each finder returns image bytes; the usual decode, orient and variant pipeline takes it from there.
// Used by: thumbs.go (Generate).
//
// Nothing here renders a document, so there is no external tool and no CGO. Files without an embedded image get no
// thumbnail (ErrUnsupported) and the interface shows the type's glyph.
package thumbs

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"image"
	"io"
	"os"
	"path"
	"strings"
)

// maxEmbeddedBytes bounds one embedded image read from a container (a cover or thumbnail is far smaller; a zip entry can claim any size).
const maxEmbeddedBytes = 32 << 20

// embedded is an image found inside a file.
type embedded struct {
	data []byte
	mime string
	// orientation is an EXIF orientation recorded outside the image (a raw's container); 0 or 1 means upright.
	orientation int
}

// findEmbedded returns the image a file of this kind carries.
func findEmbedded(kind Kind, src string) (*embedded, error) {
	switch kind {
	case KindOfficeThumb:
		return fromZip(src, "docProps/thumbnail.jpeg", "docProps/thumbnail.jpg", "docProps/thumbnail.png", "Thumbnails/thumbnail.png")
	case KindThreeMFThumb:
		return threeMFThumbnail(src)
	case KindEpubCover:
		return epubCover(src)
	case KindAudioCover:
		return audioCover(src)
	case KindRaw:
		preview, err := readRawPreview(src)
		if err != nil {
			return nil, err
		}
		return &embedded{data: preview.data, mime: "image/jpeg", orientation: preview.orientation}, nil
	}
	return nil, ErrUnsupported
}

// imageMime names the image type of an entry by its extension.
func imageMime(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	}
	return ""
}

// readZipEntry reads an entry of an open zip, at most maxEmbeddedBytes. Entry names are only looked up in the central
// directory, never turned into file paths.
func readZipEntry(zr *zip.ReadCloser, name string) (*embedded, error) {
	for _, f := range zr.File {
		if f.Name != name {
			continue
		}
		mime := imageMime(name)
		if mime == "" || f.UncompressedSize64 > maxEmbeddedBytes {
			return nil, ErrUnsupported
		}
		rc, err := f.Open()
		if err != nil {
			return nil, fmt.Errorf("open %q: %w", name, err)
		}
		defer rc.Close()
		data, err := io.ReadAll(io.LimitReader(rc, maxEmbeddedBytes+1))
		if err != nil {
			return nil, fmt.Errorf("read %q: %w", name, err)
		}
		if len(data) > maxEmbeddedBytes || len(data) == 0 {
			return nil, ErrUnsupported
		}
		return &embedded{data: data, mime: mime}, nil
	}
	return nil, ErrUnsupported
}

// fromZip returns the first of the named entries that exists.
func fromZip(src string, names ...string) (*embedded, error) {
	zr, err := zip.OpenReader(src)
	if err != nil {
		return nil, ErrUnsupported // not a zip: a damaged upload gets no thumbnail rather than a failing job
	}
	defer zr.Close()
	for _, name := range names {
		img, err := readZipEntry(zr, name)
		if errors.Is(err, ErrUnsupported) {
			continue
		}
		return img, err
	}
	return nil, ErrUnsupported
}

// threeMFThumbnail finds the thumbnail a 3MF names in its package relationships, or Metadata/thumbnail.png.
func threeMFThumbnail(src string) (*embedded, error) {
	zr, err := zip.OpenReader(src)
	if err != nil {
		return nil, ErrUnsupported
	}
	defer zr.Close()
	names := []string{"Metadata/thumbnail.png"}
	for _, f := range zr.File {
		if f.Name != "_rels/.rels" || f.UncompressedSize64 > 1<<20 {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			break
		}
		data, _ := io.ReadAll(io.LimitReader(rc, 1<<20))
		rc.Close()
		d := xml.NewDecoder(bytes.NewReader(data))
		for {
			tok, err := d.Token()
			if err != nil {
				break
			}
			se, ok := tok.(xml.StartElement)
			if !ok || se.Name.Local != "Relationship" {
				continue
			}
			var typ, target string
			for _, a := range se.Attr {
				switch a.Name.Local {
				case "Type":
					typ = a.Value
				case "Target":
					target = a.Value
				}
			}
			if strings.HasSuffix(typ, "/thumbnail") && target != "" {
				names = append([]string{strings.TrimPrefix(path.Clean(target), "/")}, names...)
			}
		}
	}
	for _, name := range names {
		img, err := readZipEntry(zr, name)
		if errors.Is(err, ErrUnsupported) {
			continue
		}
		return img, err
	}
	return nil, ErrUnsupported
}

// decodeEmbedded finds and decodes the image inside a file. The bytes go through a temporary file so the usual header
// check (pixel limit) and orientation handling apply.
func decodeEmbedded(kind Kind, src, tmpDir string) (image.Image, error) {
	found, err := findEmbedded(kind, src)
	if err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(tmpDir, "embedded-*"+extOf(found.mime))
	if err != nil {
		return nil, err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(found.data); err != nil {
		tmp.Close()
		return nil, err
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	img, err := decodeImage(tmp.Name(), found.mime)
	if err != nil || found.orientation <= 1 || jpegOrientation(bytes.NewReader(found.data)) != 1 {
		return img, err
	}
	// The camera recorded the rotation in the raw container, not in the preview: turn it upright here.
	return orient(fit(img, Sizes[0].Max), found.orientation), nil
}

func extOf(mime string) string {
	switch mime {
	case "image/png":
		return ".png"
	case "image/gif":
		return ".gif"
	case "image/webp":
		return ".webp"
	}
	return ".jpg"
}
