// @file search.go
// @description Search by meaning (the query embedded as an e5 `query` against the workspace's text chunks) and by picture (the query embedded in the image space against the photos' vectors), both asked `now`. Picture matches of a query are remembered for a while, so the Photos timeline can show them beside its word matches without asking Compass inside a listing.
// Used by: routes.go (GET /api/compass/search), internal/server (items.PictureMatches).
package compass

import (
	"context"
	"strings"
	"sync"
	"time"
)

// Match rules, set on the sample data (850 named items, 9 notes, 673 photos). e5-small scores every passage
// between about 0.75 and 0.9 and the band moves with the query, so a meaning match must stand 3.2 standard deviations
// above the query's mean as well as clear 0.8. SigLIP's text-to-picture cosines are small: a clear subject scores above
// 0.1, so a picture match must clear 0.085 and reach 85% of the best match.
const (
	MeaningFloor = 0.80
	MeaningZ     = 3.2
	PictureFloor = 0.085
	pictureShare = 0.85 // a picture scoring under this share of the best match is left out
	matchesTTL   = 10 * time.Minute
)

// Meaning finds items whose name or text is about the query.
func (s *Service) Meaning(ctx context.Context, workspace, query string, limit int) ([]Hit, error) {
	c := s.Client()
	if c == nil || !s.Enabled(FeatureMeaning) {
		return nil, nil
	}
	caps, _ := s.Caps()
	idx, err := s.index.load(s.App, workspace, SpaceText, caps.TextModel())
	if err != nil || len(idx.items) == 0 {
		return nil, err
	}
	res, err := c.EmbedText(ctx, Now, "query", []string{query})
	if err != nil || len(res.Vectors) != 1 {
		s.noteFailure(err)
		return nil, err
	}
	return idx.nearest(res.Vectors[0], MeaningFloor, limit, MeaningZ), nil
}

// nearBest keeps the hits that score at least share of the best one (hits are best first): a query with one clear match
// shows that match, not the photos that only resemble it a little.
func nearBest(hits []Hit, share float32) []Hit {
	if len(hits) == 0 {
		return hits
	}
	floor := hits[0].Score * share
	n := 0
	for n < len(hits) && hits[n].Score >= floor {
		n++
	}
	return hits[:n]
}

// Pictures finds photos whose picture shows what the query says, and remembers the match for the timeline.
func (s *Service) Pictures(ctx context.Context, workspace, query string, limit int) ([]Hit, error) {
	c := s.Client()
	if c == nil || !s.Enabled(FeaturePictures) {
		return nil, nil
	}
	caps, _ := s.Caps()
	idx, err := s.index.load(s.App, workspace, SpaceImage, caps.ImageModel())
	if err != nil || len(idx.items) == 0 {
		return nil, err
	}
	res, err := c.EmbedPictureQuery(ctx, query)
	if err != nil || len(res.Vectors) != 1 {
		s.noteFailure(err)
		return nil, err
	}
	hits := nearBest(idx.nearest(res.Vectors[0], PictureFloor, limit), pictureShare)
	ids := make([]string, len(hits))
	for i, h := range hits {
		ids[i] = h.Item
	}
	s.matches.put(workspace, query, ids, s.Now())
	return hits, nil
}

// PictureMatches are the photos a recent picture search of this query found ("" when there was none): the timeline's
// filter adds them to its word matches. It never asks Compass. Reading a match keeps it for another ten minutes, so a
// timeline being scrolled keeps its picture matches.
func (s *Service) PictureMatches(workspace, query string) []string {
	if s == nil {
		return nil
	}
	return s.matches.get(workspace, query, s.Now())
}

type matchKey struct{ workspace, query string }

type matchEntry struct {
	ids []string
	at  time.Time
}

// matchCache keeps recent picture matches.
type matchCache struct {
	mu sync.Mutex
	m  map[matchKey]matchEntry
}

func normQuery(q string) string { return strings.ToLower(strings.Join(strings.Fields(q), " ")) }

func (c *matchCache) put(ws, q string, ids []string, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.m == nil {
		c.m = map[matchKey]matchEntry{}
	}
	for k, e := range c.m {
		if now.Sub(e.at) > matchesTTL {
			delete(c.m, k)
		}
	}
	c.m[matchKey{ws, normQuery(q)}] = matchEntry{ids, now}
}

func (c *matchCache) get(ws, q string, now time.Time) []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	k := matchKey{ws, normQuery(q)}
	e, ok := c.m[k]
	if !ok || now.Sub(e.at) > matchesTTL {
		return nil
	}
	e.at = now
	c.m[k] = e
	return e.ids
}
