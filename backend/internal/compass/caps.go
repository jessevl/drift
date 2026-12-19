// @file caps.go
// @description What Compass offers (GET /v1/capabilities) and which of Drift's AI features that makes possible. A feature shows only when Compass lists what it needs: no greyed-out buttons for a Compass that is missing or still loading.
// Used by: service.go (the cached capabilities), routes.go (the features the app may show).
package compass

import "slices"

// Caps is the answer of GET /v1/capabilities.
type Caps struct {
	Version string            `json:"version"`
	Device  string            `json:"device"`
	Models  map[string]string `json:"models"`
	Tasks   []string          `json:"tasks"`
	Vision  bool              `json:"vision"`
	Embed   struct {
		Text  *struct{ Dims int } `json:"text"`
		Image *struct{ Dims int } `json:"image"`
	} `json:"embed"`
	Faces   bool      `json:"faces"`
	Loading []Loading `json:"loading"`
}

// Loading is a model Compass is still downloading or loading.
type Loading struct {
	Name     string  `json:"name"`
	Model    string  `json:"model"`
	Stage    string  `json:"stage"`
	Progress float64 `json:"progress"`
}

// Drift's AI features. Faces are People's (its own switch per workspace); the rest have a server-wide switch.
const (
	FeaturePictures = "pictures" // find photos by what is in them
	FeatureMeaning  = "meaning"  // search by meaning
	FeatureRewrite  = "rewrite"  // rewrite chosen text in a page (spelling, shorter, simpler, formal, casual, summary)
	FeatureFaces    = "faces"    // People and faces
)

// Switchable are the features with an on/off switch in Settings › Compass, in its order.
var Switchable = []string{FeaturePictures, FeatureMeaning, FeatureRewrite}

// Supports reports whether these capabilities serve a feature.
func (c Caps) Supports(feature string) bool {
	switch feature {
	case FeaturePictures:
		return c.Embed.Image != nil
	case FeatureMeaning:
		return c.Embed.Text != nil
	case FeatureRewrite:
		return slices.Contains(c.Tasks, "rewrite")
	case FeatureFaces:
		return c.Faces
	}
	return false
}

// TextModel is the model of an embedding space ("" when Compass does not offer it): vectors from another model are
// embedded again.
func (c Caps) TextModel() string  { return c.Models["embed_text"] }
func (c Caps) ImageModel() string { return c.Models["embed_image"] }
