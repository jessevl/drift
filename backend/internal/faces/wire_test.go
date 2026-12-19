// @file wire_test.go
// @description Pins the embedding wire format Compass sends: a fixed base64 string (128 unit-length little-endian float32s) decodes to the same floats and is stored as the same float16 bytes.
// Compass's TestEmbeddingWireFormat (internal/server/embedding_wire_test.go in the compass repo) encodes the same vector to the same literal; change both together.
// Used by: go test.
package faces

import (
	"context"
	"encoding/base64"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"

	"drift/internal/compass"
)

// wireFixture is v[i] = (i+1)/|(1..128)|, as float32. Same literal as in Compass's test.
const wireFixture = "vNqbOrzaGzsayGk7vNqbO2vRwjsayOk7ZF8IPLzaGzwTVi88a9FCPMJMVjwayGk8cUN9PGRfiDwQHZI8vNqbPGiYpTwTVq88vxO5PGvRwjwXj8w8wkzWPG4K4DwayOk8xoXzPHFD/TyPgAM9ZF8IPTo+DT0QHRI95vsWPbzaGz2SuSA9aJglPT53Kj0TVi896TQ0Pb8TOT2V8j09a9FCPUGwRz0Xj0w97G1RPcJMVj2YK1s9bgpgPUTpZD0ayGk98KZuPcaFcz2bZHg9cUN9PSQRgT2PgIM9+e+FPWRfiD3Pzoo9Oj6NPaWtjz0QHZI9e4yUPeb7lj1Ra5k9vNqbPSdKnj2SuaA9/SijPWiYpT3TB6g9PneqPajmrD0TVq89fsWxPek0tD1UpLY9vxO5PSqDuz2V8r09AGLAPWvRwj3WQMU9QbDHPawfyj0Xj8w9gv7OPext0T1X3dM9wkzWPS282D2YK9s9A5vdPW4K4D3ZeeI9ROnkPa9Y5z0ayOk9hTfsPfCm7j1bFvE9xoXzPTH19T2bZPg9BtT6PXFD/T3csv89JBEBPtlIAj6PgAM+RLgEPvnvBT6vJwc+ZF8IPhqXCT7Pzgo+hQYMPjo+DT7wdQ4+pa0PPlvlED4QHRI+xlQTPnuMFD4xxBU+5vsWPpszGD5Raxk+BqMaPrzaGz4="

// wireStored is that vector as Drift stores it: float16, little endian, base64.
const wireStored = "3xTfGE4b3xwXHk4fQyDfIHshFyKyIk4j6iNDJJEk3yQtJXslySUXJmQmsiYAJ04nnCfqJxwoQyhqKJEouCjfKAYpLSlUKXspoinJKfApFyo+KmQqiyqyKtkqACsnK04rdSucK8Mr6isJLBwsLyxDLFYsaix9LJEspCy4LMss3yzyLAYtGS0tLUAtVC1nLXstji2iLbUtyS3cLfAtAy4XLiouPi5RLmQueC6LLp8usi7GLtku7S4ALxQvJy87L04vYi91L4kvnC+wL8Mv1y/qL/4vCTASMBwwJjAvMDkwQzBNMFYwYDBqMHQwfTCHMJEwmzCkMK4wuDDCMMsw1TDfMA=="

func TestCompassEmbeddingWire(t *testing.T) {
	var s float64
	for i := 0; i < Dim; i++ {
		s += float64(i+1) * float64(i+1)
	}
	n := math.Sqrt(s)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"model":"m","width":10,"height":10,"faces":[{"box":[0,0,1,1],"landmarks":[[0,0],[0,0],[0,0],[0,0],[0,0]],"score":0.9,"quality":0.5,"embedding":"%s"}]}`, wireFixture)
	}))
	defer srv.Close()
	res, err := CompassAnalyzer{Client: compass.NewClient(srv.URL, "t")}.Analyze(context.Background(), []byte("x"))
	if err != nil || len(res.Faces) != 1 {
		t.Fatalf("analyze: %v, %d faces", err, len(res.Faces))
	}
	e := res.Faces[0].Embedding
	for i, got := range e {
		if want := float32(float64(i+1) / n); math.Abs(float64(got-want)) > 1e-6 {
			t.Fatalf("float %d: got %v, want %v", i, got, want)
		}
	}
	if got := base64.StdEncoding.EncodeToString(e.Encode()); got != wireStored {
		t.Fatalf("stored float16 changed:\ngot  %s\nwant %s", got, wireStored)
	}
}
