// @file client.go
// @description The HTTP client of Compass, the suite's local AI companion service (contract: compass/docs/api.md): capabilities, text tasks (whole or streamed), embeddings and faces. Background calls (`X-Priority: later`) go one at a time from this server, so Drift never queues more than one job at Compass; calls a person waits for (`now`) skip that line.
// Used by: service.go (one client per configured address), the faces analyser (internal/server wires it), the routes.
package compass

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	kitcompass "github.com/jessevl/frameer/go/compass"
)

// Priority is Compass's X-Priority: Now when a person waits, Later for background work.
type Priority string

// The two priorities.
const (
	Now   Priority = "now"
	Later Priority = "later"
)

// Error is a failed call: Compass's own error body, or (Status 0) a failure before or after one: Code is codeTransport
// when Compass could not be reached or the connection broke, codeAnswer when its answer could not be read.
type Error struct {
	Status  int
	Code    string
	Message string
	// RetryAfter is Compass's Retry-After on 503 (busy or loading).
	RetryAfter time.Duration
}

func (e *Error) Error() string {
	if e.Status == 0 {
		return "compass: " + e.Message
	}
	return fmt.Sprintf("compass: %d %s: %s", e.Status, e.Code, e.Message)
}

// The codes of a failure without an HTTP status.
const (
	codeTransport = "transport"
	codeAnswer    = "bad_answer"
)

func transportError(err error) *Error { return &Error{Code: codeTransport, Message: err.Error()} }
func answerError(msg string) *Error   { return &Error{Code: codeAnswer, Message: msg} }

// IsLoading reports whether Compass answered 503 loading (a model is not ready yet).
func IsLoading(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.Status == http.StatusServiceUnavailable && e.Code == "loading"
}

// Client calls one Compass.
type Client struct {
	URL   string
	Token string
	HTTP  *http.Client
	// t sends the calls: background calls one at a time (a call waiting for its turn gives up when its context ends),
	// and an error body without a code reads as "http" with the status line.
	t kitcompass.Transport
}

// NewClient returns a client for the address and token. Text tasks on a CPU take tens of seconds, so the timeout is long;
// callers that a person waits for pass their own context.
func NewClient(url, token string) *Client {
	c := &Client{URL: kitcompass.NormalizeURL(url), Token: strings.TrimSpace(token), HTTP: &http.Client{Timeout: 5 * time.Minute}}
	c.t.DefaultCode, c.t.SerialLater = "http", true
	return c
}

// do sends one request. A Later call holds the background line until its body is read (release).
func (c *Client) do(ctx context.Context, prio Priority, method, path, ctype string, body []byte) (*http.Response, func(), error) {
	res, done, err := c.t.Do(ctx, kitcompass.Request{HTTP: c.HTTP, URL: c.URL, Token: c.Token, Method: method, Path: path, Priority: string(prio), ContentType: ctype, Body: body})
	if err != nil {
		return nil, done, fromKit(err)
	}
	return res, done, nil
}

// fromKit gives the kit's failures Drift's shape: an answer keeps its status, code and Retry-After; no answer is
// codeTransport; a request that could not be built is codeAnswer.
func fromKit(err error) *Error {
	var ke *kitcompass.Error
	if errors.As(err, &ke) {
		return &Error{Status: ke.Status, Code: ke.Code, Message: ke.Message, RetryAfter: ke.RetryAfter}
	}
	var te *kitcompass.TransportError
	if errors.As(err, &te) {
		return transportError(te.Err)
	}
	return answerError(err.Error())
}

// call sends JSON (or raw bytes with ctype) and decodes the JSON answer into out.
func (c *Client) call(ctx context.Context, prio Priority, method, path, ctype string, body []byte, out any) error {
	res, done, err := c.do(ctx, prio, method, path, ctype, body)
	if err != nil {
		return err
	}
	defer done()
	if err := json.NewDecoder(io.LimitReader(res.Body, 64<<20)).Decode(out); err != nil {
		return answerError("read the answer: " + err.Error())
	}
	return nil
}

// Capabilities reads what this Compass offers now.
func (c *Client) Capabilities(ctx context.Context) (Caps, error) {
	var caps Caps
	err := c.call(ctx, Now, http.MethodGet, "/v1/capabilities", "", nil, &caps)
	return caps, err
}

// TextResult is a text task's answer; Output is the task's own shape.
type TextResult struct {
	Task   string          `json:"task"`
	Model  string          `json:"model"`
	Output json.RawMessage `json:"output"`
	Ms     int             `json:"ms"`
	Cached bool            `json:"cached"`
}

// Text runs a text task and waits for its whole answer.
func (c *Client) Text(ctx context.Context, prio Priority, task string, input any) (TextResult, error) {
	body, err := json.Marshal(map[string]any{"input": input})
	if err != nil {
		return TextResult{}, err
	}
	var out TextResult
	err = c.call(ctx, prio, http.MethodPost, "/v1/text/"+task, "application/json", body, &out)
	return out, err
}

// Stream runs a text task with `stream: true` (always Now): onDelta gets each piece of the readable text as it is
// written, and the final answer is returned as Text would.
func (c *Client) Stream(ctx context.Context, task string, input any, onDelta func(string)) (TextResult, error) {
	body, err := json.Marshal(map[string]any{"input": input, "stream": true})
	if err != nil {
		return TextResult{}, err
	}
	res, done, err := c.do(ctx, Now, http.MethodPost, "/v1/text/"+task, "application/json", body)
	if err != nil {
		return TextResult{}, err
	}
	defer done()
	if !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		var out TextResult // a cached answer may come whole
		err := json.NewDecoder(res.Body).Decode(&out)
		return out, err
	}
	var out TextResult
	err = readEvents(res.Body, func(event string, data []byte) error {
		switch event {
		case "delta":
			var d struct {
				Text string `json:"text"`
			}
			if json.Unmarshal(data, &d) == nil && onDelta != nil {
				onDelta(d.Text)
			}
		case "done":
			return json.Unmarshal(data, &out)
		case "error":
			e := &Error{Status: http.StatusInternalServerError, Code: "model_error", Message: "stream failed"}
			var body struct {
				Error struct{ Code, Message string } `json:"error"`
			}
			if json.Unmarshal(data, &body) == nil && body.Error.Code != "" {
				e.Code, e.Message = body.Error.Code, body.Error.Message
			}
			return e
		}
		return nil
	})
	if err == nil && out.Task == "" {
		err = transportError(errors.New("the stream ended without an answer"))
	}
	return out, err
}

// readEvents reads a text/event-stream and hands each event to fn.
func readEvents(r io.Reader, fn func(event string, data []byte) error) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64<<10), 16<<20)
	event, data := "message", []byte(nil)
	for sc.Scan() {
		line := sc.Text()
		switch {
		case line == "":
			if data != nil {
				if err := fn(event, data); err != nil {
					return err
				}
			}
			event, data = "message", nil
		case strings.HasPrefix(line, "event:"):
			event = strings.TrimSpace(line[6:])
		case strings.HasPrefix(line, "data:"):
			chunk := strings.TrimPrefix(line[5:], " ")
			if data != nil {
				data = append(data, '\n')
			}
			data = append(data, chunk...)
		}
	}
	if data != nil {
		return fn(event, data)
	}
	return sc.Err()
}

// Embedding is the answer of /v1/embed.
type Embedding struct {
	Model   string      `json:"model"`
	Dims    int         `json:"dims"`
	Vectors [][]float32 `json:"vectors"`
}

// EmbedText embeds texts in the text space; mode is "passage" (stored) or "query" (a search).
func (c *Client) EmbedText(ctx context.Context, prio Priority, mode string, texts []string) (Embedding, error) {
	body, _ := json.Marshal(map[string]any{"space": "text", "mode": mode, "texts": texts})
	var out Embedding
	err := c.call(ctx, prio, http.MethodPost, "/v1/embed", "application/json", body, &out)
	return out, err
}

// EmbedImages embeds pictures (JPEG, PNG or WebP bytes) in the image space.
func (c *Client) EmbedImages(ctx context.Context, prio Priority, images [][]byte) (Embedding, error) {
	enc := make([]string, len(images))
	for i, img := range images {
		enc[i] = base64.StdEncoding.EncodeToString(img)
	}
	body, _ := json.Marshal(map[string]any{"space": "image", "images": enc})
	var out Embedding
	err := c.call(ctx, prio, http.MethodPost, "/v1/embed", "application/json", body, &out)
	return out, err
}

// EmbedPictureQuery embeds a search ("a dog on the beach", any language) in the image space.
func (c *Client) EmbedPictureQuery(ctx context.Context, query string) (Embedding, error) {
	body, _ := json.Marshal(map[string]any{"space": "image", "texts": []string{query}})
	var out Embedding
	err := c.call(ctx, Now, http.MethodPost, "/v1/embed", "application/json", body, &out)
	return out, err
}

// Face is one face of /v1/faces, box and landmarks as fractions of the image.
type Face struct {
	Box       [4]float64    `json:"box"`
	Landmarks [5][2]float64 `json:"landmarks"`
	Score     float32       `json:"score"`
	Quality   float32       `json:"quality"`
	// Embedding is SFace's 128 floats (decoded from base64 float32).
	Embedding []float32 `json:"-"`
	Raw       string    `json:"embedding"`
}

// Faces is the answer of /v1/faces.
type Faces struct {
	Model  string `json:"model"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Faces  []Face `json:"faces"`
	// ImageModel and ImageVector are set when the image-space vector was asked for.
	ImageModel  string    `json:"-"`
	ImageVector []float32 `json:"-"`
	Image       *struct {
		Model  string `json:"model"`
		Vector string `json:"vector"`
	} `json:"image_embedding"`
}

// DetectFaces finds and embeds the faces of a picture (the 768 px variant's bytes); withImage also returns the
// picture's image-space vector, so one call serves People and picture search.
func (c *Client) DetectFaces(ctx context.Context, prio Priority, img []byte, ctype string, withImage bool) (Faces, error) {
	path := "/v1/faces"
	if withImage {
		path += "?image_embedding=1"
	}
	var out Faces
	if err := c.call(ctx, prio, http.MethodPost, path, ctype, img, &out); err != nil {
		return out, err
	}
	for i := range out.Faces {
		v, err := decodeFloats(out.Faces[i].Raw)
		if err != nil {
			return out, answerError("read a face embedding: " + err.Error())
		}
		out.Faces[i].Embedding, out.Faces[i].Raw = v, ""
	}
	if out.Image != nil {
		v, err := decodeFloats(out.Image.Vector)
		if err != nil {
			return out, answerError("read the image vector: " + err.Error())
		}
		out.ImageModel, out.ImageVector, out.Image = out.Image.Model, v, nil
	}
	return out, nil
}

// decodeFloats reads base64 little-endian float32s.
func decodeFloats(s string) ([]float32, error) {
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	if len(raw)%4 != 0 {
		return nil, errors.New("not a whole number of float32s")
	}
	out := make([]float32, len(raw)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(raw[4*i:]))
	}
	return out, nil
}

// Retry reports whether a failed call may work later because of Compass, not of this input: Compass unreachable or
// the connection broken, busy or loading (503), refusing the token (401), or not knowing the endpoint (404, an older
// Compass). Anything else (a rejected input, a model error, an answer that could not be read, or an error that is not
// Compass's at all, such as a database or storage failure) is a failure of this one item.
func Retry(err error) bool {
	var e *Error
	if !errors.As(err, &e) {
		return false
	}
	switch e.Status {
	case 0:
		return e.Code == codeTransport
	case http.StatusServiceUnavailable, http.StatusUnauthorized, http.StatusNotFound:
		return true
	}
	return false
}

// Rejected reports whether Compass refused this input for good (400 bad input, 413 too large, 422 unsupported): it is
// not sent again until it changes.
func Rejected(err error) bool {
	var e *Error
	if !errors.As(err, &e) {
		return false
	}
	return e.Status == http.StatusBadRequest || e.Status == http.StatusRequestEntityTooLarge || e.Status == http.StatusUnprocessableEntity
}
