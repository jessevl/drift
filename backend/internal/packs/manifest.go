// @file manifest.go
// @description The manifest of a data pack: its name and version, licence and attribution, and the files to fetch, each with a URL, a size and a pinned SHA-256. Also the validation that keeps a manifest (and a mirror's base URL) from writing outside the pack directory.
// Used by: service.go, internal/places (the place-names manifest), internal/server (registration).
//
// Packs are large optional data (a bigger place table) that Drift never ships in the image
// and never downloads on its own: an administrator starts the download after seeing its size.
package packs

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// File is one file of a pack.
type File struct {
	// Name is the file name inside the pack directory (no path).
	Name string `json:"name"`
	// URL is the upstream address. When DRIFT_PACKS_URL is set the file is fetched from <base>/<pack>/<version>/<name> instead.
	URL string `json:"url"`
	// SHA256 is the lower-case hex digest the bytes must have. A file that does not match is deleted and never used.
	SHA256 string `json:"sha256"`
	// Size is the exact byte count; a download that runs past it is cut off. For an unpinned file it is the nominal size
	// (progress and the size shown before the download).
	Size int64 `json:"size"`
	// Unpinned marks upstream data that changes under a fixed address (GeoNames rebuilds its dumps daily): there is no
	// SHA-256 or exact size to pin. It is verified by MinSize..MaxSize and by the pack's check of the downloaded content
	// (SetCheck), and the SHA-256 Drift computed is recorded in the packs row.
	Unpinned bool  `json:"unpinned,omitempty"`
	MinSize  int64 `json:"minSize,omitempty"`
	MaxSize  int64 `json:"maxSize,omitempty"`
	// Needs names an install option that must be set for the file to be fetched ("languages"); empty means always.
	Needs string `json:"needs,omitempty"`
	// Transient files are verified and handed to the pack's processor, then deleted (a large source a smaller derived file is made from).
	Transient bool `json:"transient,omitempty"`
}

// Manifest describes one pack.
type Manifest struct {
	Name        string `json:"name"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Version     string `json:"version"`
	Licence     string `json:"licence"`
	// Attribution is the credit line the licence asks for (shown in Settings and on the About page).
	Attribution string `json:"attribution"`
	// Languages are the ISO 639-1 codes an install may ask localized names for (packs without a language option leave it empty).
	Languages []string `json:"languages,omitempty"`
	Files     []File   `json:"files"`
}

var (
	namePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)
	shaPattern  = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// Validate reports why a manifest cannot be used.
func (m Manifest) Validate() error {
	if !namePattern.MatchString(m.Name) {
		return fmt.Errorf("pack name %q is not a lower-case slug", m.Name)
	}
	if !namePattern.MatchString(m.Version) {
		return fmt.Errorf("pack %s: version %q is not a plain token", m.Name, m.Version)
	}
	if m.Licence == "" || m.Attribution == "" {
		return fmt.Errorf("pack %s: licence and attribution are required", m.Name)
	}
	if len(m.Files) == 0 {
		return fmt.Errorf("pack %s: no files", m.Name)
	}
	seen := map[string]bool{}
	for _, f := range m.Files {
		if f.Name == "" || strings.ContainsAny(f.Name, `/\`) || f.Name == "." || f.Name == ".." || strings.HasPrefix(f.Name, ".") {
			return fmt.Errorf("pack %s: file name %q is not a plain name", m.Name, f.Name)
		}
		if seen[f.Name] {
			return fmt.Errorf("pack %s: file %q listed twice", m.Name, f.Name)
		}
		seen[f.Name] = true
		if f.Unpinned {
			if f.MinSize < 1 || f.MaxSize < f.MinSize || f.Size < f.MinSize || f.Size > f.MaxSize {
				return fmt.Errorf("pack %s: unpinned file %s needs 0 < minSize <= size <= maxSize", m.Name, f.Name)
			}
		} else {
			if !shaPattern.MatchString(f.SHA256) {
				return fmt.Errorf("pack %s: file %s has no pinned SHA-256", m.Name, f.Name)
			}
			if f.Size < 1 {
				return fmt.Errorf("pack %s: file %s has no size", m.Name, f.Name)
			}
		}
		if u, err := url.Parse(f.URL); err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
			return fmt.Errorf("pack %s: file %s has no http(s) URL", m.Name, f.Name)
		}
	}
	return nil
}

// Options are what the administrator chose when starting a download.
type Options struct {
	// Languages are ISO 639-1 codes for the localized place names ("de", "fr").
	Languages []string `json:"languages,omitempty"`
}

var languagePattern = regexp.MustCompile(`^[a-z]{2,3}$`)

// Clean drops invalid and repeated language codes.
func (o Options) Clean() Options {
	var out []string
	seen := map[string]bool{}
	for _, l := range o.Languages {
		l = strings.ToLower(strings.TrimSpace(l))
		if languagePattern.MatchString(l) && !seen[l] {
			seen[l] = true
			out = append(out, l)
		}
	}
	return Options{Languages: out}
}

// Wants reports whether the options select a file.
func (o Options) Wants(f File) bool {
	switch f.Needs {
	case "":
		return true
	case "languages":
		return len(o.Languages) > 0
	}
	return false
}

// Selected is the files an install with the options fetches, and their total size.
func (m Manifest) Selected(o Options) (files []File, total int64) {
	for _, f := range m.Files {
		if o.Wants(f) {
			files = append(files, f)
			total += f.Size
		}
	}
	return files, total
}

// FileURL is where a file is fetched from: the manifest's own address, or the mirror's layout under base.
func (m Manifest) FileURL(f File, base string) string {
	if base == "" {
		return f.URL
	}
	return strings.TrimRight(base, "/") + "/" + m.Name + "/" + m.Version + "/" + f.Name
}
