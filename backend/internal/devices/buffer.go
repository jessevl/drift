// @file buffer.go
// @description A minimal http.ResponseWriter that keeps what PocketBase's session response writes, so the claim answer can extend it.
// Used by: grants.go.
package devices

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
)

type bufferedResponse struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (b *bufferedResponse) Header() http.Header         { return b.header }
func (b *bufferedResponse) WriteHeader(status int)      { b.status = status }
func (b *bufferedResponse) Write(p []byte) (int, error) { return b.body.Write(p) }

func (b *bufferedResponse) decode() (map[string]any, error) {
	if b.status != 0 && b.status != http.StatusOK {
		return nil, fmt.Errorf("session response answered %d", b.status)
	}
	var out map[string]any
	if err := json.Unmarshal(b.body.Bytes(), &out); err != nil {
		return nil, fmt.Errorf("read the session response: %w", err)
	}
	return out, nil
}
