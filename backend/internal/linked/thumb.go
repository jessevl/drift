// @file thumb.go
// @description Thumbnails of files in a linked folder, made on first request into pb_data/linked-cache.
// Used by: routes.go (GET .../thumb).
//
// The cache key is the file's real path, size and modification time, so an edited file gets a new thumbnail and an
// old one is simply never asked for again. Nothing here writes next to the source: the linked folder is read-only.
package linked

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"drift/internal/thumbs"
)

// maxThumbJobs bounds thumbnail generation: a screen of tiles asks for dozens at once, and each decode is heavy.
const maxThumbJobs = 2

// ErrNoThumbnail means the file's type has no thumbnail.
var ErrNoThumbnail = errors.New("no thumbnail for this type")

// ThumbPath returns the cached WebP variant ("s", "m" or "l") of the file, making it first when needed.
func (s *Service) ThumbPath(ctx context.Context, realPath, variant string) (string, error) {
	if s.CacheDir == "" || s.Gen == nil {
		return "", ErrNoThumbnail
	}
	mime := MimeOf(realPath)
	if thumbs.KindOf(mime) == thumbs.KindNone {
		return "", ErrNoThumbnail
	}
	info, err := os.Stat(realPath)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%d\x00%d", realPath, info.Size(), info.ModTime().UnixNano())))
	key := hex.EncodeToString(sum[:])
	dir := filepath.Join(s.CacheDir, key[:2], key)
	out := filepath.Join(dir, variant+".webp")
	if _, err := os.Stat(out); err == nil {
		return out, nil
	}

	s.mu.Lock()
	if s.thumbs == nil {
		s.thumbs = make(chan struct{}, maxThumbJobs)
	}
	slots := s.thumbs
	s.mu.Unlock()
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-ctx.Done():
		return "", ctx.Err()
	}

	tmp := filepath.Join(s.CacheDir, ".tmp")
	if err := os.MkdirAll(tmp, 0o700); err != nil {
		return "", fmt.Errorf("create thumbnail cache: %w", err)
	}
	res, err := s.Gen.Generate(ctx, realPath, mime, tmp)
	if errors.Is(err, thumbs.ErrUnsupported) {
		return "", ErrNoThumbnail
	}
	if err != nil {
		return "", fmt.Errorf("thumbnail of %s: %w", filepath.Base(realPath), err)
	}
	defer os.RemoveAll(res.WorkingDir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("create thumbnail cache: %w", err)
	}
	for name, src := range res.Variants {
		if err := os.Rename(src, filepath.Join(dir, name+".webp")); err != nil {
			return "", fmt.Errorf("store thumbnail: %w", err)
		}
	}
	if _, err := os.Stat(out); err != nil {
		return "", ErrNoThumbnail
	}
	return out, nil
}
