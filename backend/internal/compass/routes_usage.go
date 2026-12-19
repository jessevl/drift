// @file routes_usage.go
// @description Settings › Compass, AI use, for the server owner: GET /api/compass/usage passes on Compass's own count of what Drift asked of it (`GET /v1/usage` with Drift's token: requests, failures, latency, compute and tokens per function, for the last 24 hours and 7 days; counts and timings only, never any input). Without Compass, or with a Compass too old to count (404), it answers 404 so the page says so; any other failure is 502.
// Used by: routes.go (registration).
package compass

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// Usage reads this app's own usage from Compass, as Compass sends it (docs/api/compass.md, "AI use").
func (c *Client) Usage(ctx context.Context) (json.RawMessage, error) {
	var out json.RawMessage
	err := c.call(ctx, Now, http.MethodGet, "/v1/usage", "", nil, &out)
	return out, err
}

func (s *Service) usage(e *core.RequestEvent) error {
	if err := requireOwner(e); err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	client := s.Client()
	if client == nil {
		return router.NewNotFoundError("Compass is not set up", nil)
	}
	ctx, cancel := context.WithTimeout(e.Request.Context(), 5*time.Second)
	defer cancel()
	body, err := client.Usage(ctx)
	if err != nil {
		var ce *Error
		if errors.As(err, &ce) && ce.Status == http.StatusNotFound {
			return router.NewNotFoundError("This Compass does not count its use", nil)
		}
		return router.NewApiError(http.StatusBadGateway, "Compass did not say how much it was used", nil)
	}
	return e.JSON(http.StatusOK, body)
}
