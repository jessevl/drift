// @file parity_test.go
// @description The parity rule of Compass's contract (compass/docs/api.md, `/v1/faces`): a running Compass must find the same faces as the reference in testdata, so stored faces stay comparable when Compass changes. testdata/parity holds one photo as a 768 px JPEG and as a 768 px lossy WebP (how Drift stores its m variant) and expected.json, the boxes, landmarks and SFace embeddings expected for them (WebP decoded with gen2brain/webp). Each face must come back with box IoU >= 0.95 and embedding cosine >= 0.995, the bounds api.md promises.
//
// It needs a Compass, so it runs only when DRIFT_PARITY_COMPASS_URL (and DRIFT_PARITY_COMPASS_TOKEN) are set, e.g.
// against the development instance: `DRIFT_PARITY_COMPASS_URL=http://127.0.0.1:18040 DRIFT_PARITY_COMPASS_TOKEN=… go test
// ./internal/faces -run Parity`. Photo: Apollo 11 crew portrait, NASA S69-31740, public domain (a work of the US government).
package faces_test

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"drift/internal/compass"
	"drift/internal/faces"
)

type parityFace struct {
	Box       [4]float64  `json:"box"`
	Landmarks [10]float64 `json:"landmarks"`
	Score     float32     `json:"score"`
	Embedding []float32   `json:"embedding"`
}

// The bounds of compass/docs/api.md.
const (
	parityIoU    = 0.95
	parityCosine = 0.995
)

func iou(a, b [4]float64) float64 {
	x0, y0 := math.Max(a[0], b[0]), math.Max(a[1], b[1])
	x1, y1 := math.Min(a[0]+a[2], b[0]+b[2]), math.Min(a[1]+a[3], b[1]+b[3])
	inter := math.Max(0, x1-x0) * math.Max(0, y1-y0)
	union := a[2]*a[3] + b[2]*b[3] - inter
	if union <= 0 {
		return 0
	}
	return inter / union
}

func cosine(a, b []float32) float64 {
	var dot, na, nb float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		na += float64(a[i]) * float64(a[i])
		nb += float64(b[i]) * float64(b[i])
	}
	return dot / math.Sqrt(na*nb)
}

func TestParityFixturesAreWhole(t *testing.T) {
	want := readParity(t)
	for _, name := range []string{"crew.jpg", "crew.webp"} {
		faces, ok := want[name]
		if !ok || len(faces) != 3 {
			t.Fatalf("%s: %d expected faces, want the crew's 3", name, len(faces))
		}
		for _, f := range faces {
			if len(f.Embedding) != 128 || f.Box[2] <= 0 || f.Box[3] <= 0 {
				t.Fatalf("%s: a malformed expected face %+v", name, f.Box)
			}
		}
	}
}

func readParity(t *testing.T) map[string][]parityFace {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", "parity", "expected.json"))
	if err != nil {
		t.Fatal(err)
	}
	var files map[string]struct {
		Faces []parityFace `json:"faces"`
	}
	if err := json.Unmarshal(raw, &files); err != nil {
		t.Fatal(err)
	}
	out := map[string][]parityFace{}
	for name, f := range files {
		out[name] = f.Faces
	}
	return out
}

func TestCompassFacesParity(t *testing.T) {
	url := os.Getenv("DRIFT_PARITY_COMPASS_URL")
	if url == "" {
		t.Skip("set DRIFT_PARITY_COMPASS_URL (and DRIFT_PARITY_COMPASS_TOKEN) to check a running Compass")
	}
	client := compass.NewClient(url, os.Getenv("DRIFT_PARITY_COMPASS_TOKEN"))
	for name, want := range readParity(t) {
		t.Run(name, func(t *testing.T) {
			img, err := os.ReadFile(filepath.Join("testdata", "parity", name))
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			var got []faces.Found
			if filepath.Ext(name) == ".webp" {
				// The way the scan sends a photo's m variant.
				res, err := faces.CompassAnalyzer{Client: client}.Analyze(ctx, img)
				if err != nil {
					t.Fatal(err)
				}
				got = res.Faces
			} else {
				res, err := client.DetectFaces(ctx, compass.Now, img, "image/jpeg", false)
				if err != nil {
					t.Fatal(err)
				}
				for _, f := range res.Faces {
					got = append(got, faces.Found{X: f.Box[0], Y: f.Box[1], W: f.Box[2], H: f.Box[3], Embedding: embeddingOf(f.Embedding)})
				}
			}
			if len(got) != len(want) {
				t.Fatalf("%d faces, want %d", len(got), len(want))
			}
			for i, w := range want {
				best, at := 0.0, -1
				for j, g := range got {
					if v := iou(w.Box, [4]float64{g.X, g.Y, g.W, g.H}); v > best {
						best, at = v, j
					}
				}
				if best < parityIoU {
					t.Errorf("face %d: best box IoU %.4f, want >= %.2f", i, best, parityIoU)
					continue
				}
				c := cosine(w.Embedding, got[at].Embedding[:])
				if c < parityCosine {
					t.Errorf("face %d: embedding cosine %.5f, want >= %.3f", i, c, parityCosine)
				}
				t.Logf("face %d: box IoU %.4f, embedding cosine %.5f", i, best, c)
			}
		})
	}
}

func embeddingOf(v []float32) faces.Embedding {
	var e faces.Embedding
	copy(e[:], v)
	return e
}
