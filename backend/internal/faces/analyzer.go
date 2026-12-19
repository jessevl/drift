// @file analyzer.go
// @description Finding faces is Compass's work (`/v1/faces`, YuNet and SFace models). The analyser sends a photo's 768 px WebP and turns the answer into Found faces: box and landmarks as fractions, score, quality and a unit embedding. When picture search is on, the same call brings the photo's image-space vector.
// Used by: scan.go (the faces step and scan), internal/server (wiring).
package faces

import (
	"context"

	"drift/internal/compass"
)

// Found is one analysed face. Box values are fractions of the image (0..1).
type Found struct {
	X, Y, W, H float64
	Landmarks  [10]float64 // fractions too
	Score      float32
	// Quality favours large, confident faces; clustering and the review queue use the better ones first.
	Quality   float32
	Embedding Embedding
}

// Analysis is what one photo gave: its faces and, when asked for, its image-space vector.
type Analysis struct {
	Faces       []Found
	ImageModel  string
	ImageVector []float32
}

// Analyzer finds and embeds the faces of a picture (its encoded bytes); Compass, or a stub in tests.
type Analyzer interface {
	Analyze(ctx context.Context, img []byte) (Analysis, error)
}

// CompassAnalyzer asks Compass in the background (`X-Priority: later`).
type CompassAnalyzer struct {
	Client *compass.Client
	// WithImage also asks for the image-space vector (picture search is on).
	WithImage bool
}

// Analyze sends the picture and reads the faces back.
func (a CompassAnalyzer) Analyze(ctx context.Context, img []byte) (Analysis, error) {
	res, err := a.Client.DetectFaces(ctx, compass.Later, img, "image/webp", a.WithImage)
	if err != nil {
		return Analysis{}, err
	}
	out := Analysis{ImageModel: res.ImageModel, ImageVector: res.ImageVector}
	for _, f := range res.Faces {
		emb, ok := normalize(f.Embedding)
		if !ok {
			continue
		}
		found := Found{X: f.Box[0], Y: f.Box[1], W: f.Box[2], H: f.Box[3], Score: f.Score, Quality: f.Quality, Embedding: emb}
		for i, p := range f.Landmarks {
			found.Landmarks[2*i], found.Landmarks[2*i+1] = p[0], p[1]
		}
		out.Faces = append(out.Faces, found)
	}
	return out, nil
}
