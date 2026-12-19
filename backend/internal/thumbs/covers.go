// @file covers.go
// @description Cover images found inside books and music: the cover of an EPUB (named by its package document: the `cover-image` property, the `cover` meta, or an image called cover) and the picture embedded in an audio file's tags (ID3, MP4, FLAC), read with the pure-Go dhowden/tag.
// Used by: embedded.go (KindEpubCover, KindAudioCover).
package thumbs

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"os"
	"path"
	"strings"

	dtag "github.com/dhowden/tag"
)

// epubCover finds the cover image of an EPUB.
func epubCover(src string) (*embedded, error) {
	zr, err := zip.OpenReader(src)
	if err != nil {
		return nil, ErrUnsupported
	}
	defer zr.Close()
	read := func(name string, limit int64) []byte {
		for _, f := range zr.File {
			if f.Name != name || f.UncompressedSize64 > uint64(limit) {
				continue
			}
			rc, err := f.Open()
			if err != nil {
				return nil
			}
			defer rc.Close()
			data, _ := io.ReadAll(io.LimitReader(rc, limit))
			return data
		}
		return nil
	}

	var container struct {
		Rootfiles []struct {
			Path string `xml:"full-path,attr"`
		} `xml:"rootfiles>rootfile"`
	}
	if xml.Unmarshal(read("META-INF/container.xml", 1<<20), &container) != nil || len(container.Rootfiles) == 0 {
		return nil, ErrUnsupported
	}
	opfPath := container.Rootfiles[0].Path
	var pkg struct {
		Meta []struct {
			Name    string `xml:"name,attr"`
			Content string `xml:"content,attr"`
		} `xml:"metadata>meta"`
		Items []struct {
			ID         string `xml:"id,attr"`
			Href       string `xml:"href,attr"`
			Type       string `xml:"media-type,attr"`
			Properties string `xml:"properties,attr"`
		} `xml:"manifest>item"`
	}
	if xml.Unmarshal(read(opfPath, 4<<20), &pkg) != nil {
		return nil, ErrUnsupported
	}

	coverID := ""
	for _, m := range pkg.Meta {
		if m.Name == "cover" {
			coverID = m.Content
		}
	}
	href := ""
	for _, it := range pkg.Items {
		if !strings.HasPrefix(it.Type, "image/") {
			continue
		}
		switch {
		case strings.Contains(" "+it.Properties+" ", " cover-image "):
			href = it.Href
		case href == "" && coverID != "" && it.ID == coverID:
			href = it.Href
		}
	}
	if href == "" {
		for _, it := range pkg.Items {
			if strings.HasPrefix(it.Type, "image/") && strings.Contains(strings.ToLower(it.ID+path.Base(it.Href)), "cover") {
				href = it.Href
				break
			}
		}
	}
	if href == "" {
		return nil, ErrUnsupported
	}
	name := path.Clean(path.Join(path.Dir(opfPath), href))
	if strings.HasPrefix(name, "../") || name == ".." {
		return nil, ErrUnsupported
	}
	return readZipEntry(zr, name)
}

// audioCover returns the picture in an audio file's tags.
func audioCover(src string) (*embedded, error) {
	f, err := os.Open(src)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	m, err := dtag.ReadFrom(f)
	if err != nil {
		return nil, ErrUnsupported
	}
	pic := m.Picture()
	if pic == nil || len(pic.Data) == 0 || len(pic.Data) > maxEmbeddedBytes {
		return nil, ErrUnsupported
	}
	mime := strings.ToLower(pic.MIMEType)
	if mime == "image/jpg" {
		mime = "image/jpeg"
	}
	if !bytes.HasPrefix([]byte(mime), []byte("image/")) {
		mime = imageMime("x." + pic.Ext)
	}
	if mime != "image/jpeg" && mime != "image/png" && mime != "image/gif" && mime != "image/webp" {
		return nil, errors.Join(ErrUnsupported, errors.New("unknown cover type"))
	}
	return &embedded{data: pic.Data, mime: mime}, nil
}
