// @file folders.go
// @description The linked folders an operator mounted into the container (DRIFT_LINKED) and the one rule that keeps every path inside them.
// Used by: every other file of this package, internal/server (wiring), internal/config.
//
// DRIFT_LINKED=<name>:/linked/<name>,... names directories that Yard (or a compose file) mounted read-only. Nothing
// in them is copied into Drift's storage; they are listed live from disk. Because they are real directories on the
// server, every path a client names is resolved and checked against the root before any file is touched.
package linked

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Folder is one linked folder.
type Folder struct {
	// Name is what the person sees and what the URL carries.
	Name string
	// Root is the directory inside the container.
	Root string
}

// ErrOutside is returned for a path that is not inside the linked folder, or that reaches outside through a symlink.
var ErrOutside = errors.New("the path is outside the linked folder")

// ReadOnlyMessage is what every refused write says.
const ReadOnlyMessage = "Read-only. Lives on the server's disk."

// Parse reads DRIFT_LINKED: comma-separated name:path pairs. A malformed pair is an error (a typo must not silently
// leave a folder unlinked or, worse, mislabelled); an empty value is no folders.
func Parse(spec string) ([]Folder, error) {
	var out []Folder
	seen := map[string]bool{}
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, root, ok := strings.Cut(part, ":")
		name, root = strings.TrimSpace(name), strings.TrimSpace(root)
		if !ok || name == "" || root == "" {
			return nil, fmt.Errorf("DRIFT_LINKED entry %q is not <name>:<path>", part)
		}
		if strings.ContainsAny(name, "/\\\x00") || name == "." || name == ".." {
			return nil, fmt.Errorf("DRIFT_LINKED name %q must not contain slashes", name)
		}
		if !filepath.IsAbs(root) {
			return nil, fmt.Errorf("DRIFT_LINKED path %q for %q must be absolute", root, name)
		}
		key := strings.ToLower(name)
		if seen[key] {
			return nil, fmt.Errorf("DRIFT_LINKED names %q twice", name)
		}
		seen[key] = true
		out = append(out, Folder{Name: name, Root: filepath.Clean(root)})
	}
	return out, nil
}

// Find returns the folder with the name (case-insensitive).
func Find(folders []Folder, name string) (Folder, bool) {
	for _, f := range folders {
		if strings.EqualFold(f.Name, name) {
			return f, true
		}
	}
	return Folder{}, false
}

// Resolve turns a slash-separated path relative to the folder ("" is the folder itself) into the real path on disk.
// It refuses anything that is not local (absolute, "..", NUL) and anything whose real location, after following
// every symlink, is not inside the folder's real root. The same rule as Lighthouse's resolve (a stored path may not
// reach other files), plus symlinks, which a library on a shared disk can contain.
//
// A path that does not exist is not an error here for the part that is missing: the caller's Stat reports it. Only
// the existing prefix is checked, so a dangling link cannot be used to probe outside either (EvalSymlinks fails on
// it and the path is refused).
func Resolve(root, rel string) (string, error) {
	if strings.ContainsRune(rel, 0) {
		return "", ErrOutside
	}
	rel = strings.Trim(rel, "/")
	local := filepath.FromSlash(rel)
	if rel != "" && !filepath.IsLocal(local) {
		return "", ErrOutside
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", fmt.Errorf("resolve linked folder %s: %w", root, err)
	}
	return contain(realRoot, filepath.Join(realRoot, local))
}

// contain resolves the symlinks of candidate and checks the result is inside realRoot (which is already resolved).
func contain(realRoot, candidate string) (string, error) {
	full, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			// Either missing or a dangling symlink: both are "not there" for the client and neither is followed.
			return "", os.ErrNotExist
		}
		return "", err
	}
	if full != realRoot && !strings.HasPrefix(full, realRoot+string(filepath.Separator)) {
		return "", ErrOutside
	}
	return full, nil
}
