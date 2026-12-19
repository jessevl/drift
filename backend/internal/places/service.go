// @file service.go
// @description Tier 3: an optional street and landmark name service the administrator sets (a self-hosted Nominatim or Photon), the settings stored in `_params`, the `geo_cache` table (one answer per ~100 m cell) and the rate-limited `geo-service` job that fills it.
// Used by: internal/server (wiring), routes.go (settings), the item place endpoint (details).
//
// Off by default: nothing is sent anywhere until an administrator sets an address. Only the centre of a ~100 m cell is
// sent (never an exact photo position, never a file name or an id), at most one request per second, from a background job.
// The service never changes the city, region or country; it adds a street or landmark line ("Rua Augusta") that the
// info panel shows in front of them.
package places

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

const (
	// ServiceJob is the job that asks the service for the cells it has not seen.
	ServiceJob = "geo-service"
	// ServiceBatch is how many cells one run asks for before it queues the next run.
	ServiceBatch = 40

	serviceParam = "drift_geo_service"
)

// Service kinds.
const (
	KindNominatim = "nominatim"
	KindPhoton    = "photon"
)

// ServiceConfig is the administrator's setting.
type ServiceConfig struct {
	// URL is the base address ("https://nominatim.example.lan"), "" for off.
	URL  string `json:"url"`
	Kind string `json:"kind"`
}

// Enabled reports whether a service is set.
func (c ServiceConfig) Enabled() bool { return c.URL != "" }

// Validate cleans and checks a setting.
func (c ServiceConfig) Validate() (ServiceConfig, error) {
	c.URL = strings.TrimRight(strings.TrimSpace(c.URL), "/")
	if c.Kind == "" {
		c.Kind = KindNominatim
	}
	if c.Kind != KindNominatim && c.Kind != KindPhoton {
		return c, errors.New("kind must be nominatim or photon")
	}
	if c.URL == "" {
		return ServiceConfig{Kind: c.Kind}, nil
	}
	u, err := url.Parse(c.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.RawQuery != "" {
		return c, errors.New("the address must be an http or https URL")
	}
	return c, nil
}

// Param reads a value of the `_params` settings table ("" when unset).
func Param(app core.App, id string) string {
	var v string
	if err := app.DB().NewQuery("SELECT COALESCE(value, '') FROM _params WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&v); err != nil {
		return ""
	}
	return v
}

// SetParam stores a JSON text in `_params`.
func SetParam(app core.App, id, jsonText string) error {
	_, err := app.DB().NewQuery("INSERT INTO _params (id, value, created, updated) VALUES ({:id}, {:v}, datetime('now'), datetime('now')) ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated = excluded.updated").
		Bind(dbx.Params{"id": id, "v": jsonText}).Execute()
	if err != nil {
		return fmt.Errorf("store setting %s: %w", id, err)
	}
	return nil
}

// LoadServiceConfig reads the setting and tells Locate whether to add cache cells.
func LoadServiceConfig(app core.App) ServiceConfig {
	var c ServiceConfig
	_ = json.Unmarshal([]byte(Param(app, serviceParam)), &c)
	if v, err := c.Validate(); err == nil {
		c = v
	} else {
		c = ServiceConfig{}
	}
	SetServiceEnabled(c.Enabled())
	return c
}

// SaveServiceConfig stores the setting. Turning the service off forgets everything it answered.
func SaveServiceConfig(app core.App, c ServiceConfig) (ServiceConfig, error) {
	c, err := c.Validate()
	if err != nil {
		return c, err
	}
	b, _ := json.Marshal(c)
	if err := SetParam(app, serviceParam, string(b)); err != nil {
		return c, err
	}
	if !c.Enabled() {
		if _, err := app.DB().NewQuery("DELETE FROM geo_cache").Execute(); err != nil {
			return c, fmt.Errorf("clear geo_cache: %w", err)
		}
	}
	SetServiceEnabled(c.Enabled())
	return c, nil
}

// Geocoder runs the background work of the geocoder: the street service and the relabel walk.
type Geocoder struct {
	App    core.App
	Client *http.Client
	// Interval is the pause before each request to the service (the public Nominatim policy is one per second).
	Interval time.Duration
	// Changed is told which workspace got new place data (cached summaries must be rebuilt).
	Changed func(workspace string)
}

// NewGeocoder returns a geocoder with the default pacing.
func NewGeocoder(app core.App) *Geocoder {
	return &Geocoder{App: app, Client: &http.Client{Timeout: 20 * time.Second}, Interval: 1100 * time.Millisecond}
}

// RegisterJobs adds the handlers to the job manager (lowest priorities: this is polish).
func (g *Geocoder) RegisterJobs(m *jobs.Manager) {
	m.Register(ServiceJob, g.runService, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -18})
	m.Register(RelabelJob, g.runRelabel, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -17})
}

// EnqueueService queues a run of the street service job (a no-op when one is pending).
func EnqueueService(ctx context.Context, m *jobs.Manager) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: ServiceJob, Target: "all"})
	return err
}

func (g *Geocoder) runService(ctx context.Context, job jobs.Job) error {
	cfg := LoadServiceConfig(g.App)
	if !cfg.Enabled() {
		return nil
	}
	var cells []string
	err := g.App.DB().NewQuery(`SELECT DISTINCT printf('%d,%d', CAST(ROUND(lat * 1000) AS INTEGER), CAST(ROUND(lon * 1000) AS INTEGER)) AS cell
		FROM items WHERE (lat != 0 OR lon != 0) AND deleted = '' AND cell NOT IN (SELECT cell FROM geo_cache) LIMIT {:n}`).
		Bind(dbx.Params{"n": ServiceBatch}).Column(&cells)
	if err != nil {
		return fmt.Errorf("select cells to ask: %w", err)
	}
	for _, cell := range cells {
		lat, lon, ok := CellCenter(cell)
		if !ok {
			continue
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(g.Interval):
		}
		detail, err := cfg.Lookup(ctx, g.Client, lat, lon)
		if err != nil {
			return err // the next run retries the same cells, after the backoff
		}
		data, _ := json.Marshal(map[string]string{"detail": detail})
		if _, err := g.App.DB().NewQuery(`INSERT OR REPLACE INTO geo_cache (cell, data, source, fetched) VALUES ({:c}, {:d}, {:s}, {:t})`).
			Bind(dbx.Params{"c": cell, "d": string(data), "s": cfg.Kind, "t": time.Now().UTC().Format("2006-01-02 15:04:05.000Z")}).Execute(); err != nil {
			return fmt.Errorf("cache cell %s: %w", cell, err)
		}
	}
	if len(cells) == ServiceBatch {
		_, err := jobs.Get(g.App).EnqueueSpec(ctx, jobs.Spec{Type: ServiceJob, Target: "all"})
		return err
	}
	return nil
}

// Lookup asks the service for the street or landmark at a coordinate. "" is a valid answer (nothing worth naming).
func (c ServiceConfig) Lookup(ctx context.Context, client *http.Client, lat, lon float64) (string, error) {
	q := url.Values{"lat": {fmt.Sprintf("%.5f", lat)}, "lon": {fmt.Sprintf("%.5f", lon)}}
	if c.Kind == KindNominatim {
		q.Set("format", "jsonv2")
		q.Set("zoom", "18")
		q.Set("addressdetails", "1")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.URL+"/reverse?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Drift (self-hosted photos)")
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("ask the place service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		return "", fmt.Errorf("the place service answered %d", resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK {
		return "", nil // a 4xx for this point: remember "nothing" rather than ask again
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", fmt.Errorf("read the place service answer: %w", err)
	}
	if c.Kind == KindPhoton {
		return parsePhoton(body), nil
	}
	return parseNominatim(body), nil
}

func parseNominatim(body []byte) string {
	var r struct {
		Name    string            `json:"name"`
		Address map[string]string `json:"address"`
	}
	if json.Unmarshal(body, &r) != nil {
		return ""
	}
	city := firstOf(r.Address, "city", "town", "village", "municipality", "hamlet")
	if r.Name != "" && r.Name != city {
		return r.Name
	}
	return firstOf(r.Address, "road", "pedestrian", "footway", "path", "square")
}

func parsePhoton(body []byte) string {
	var r struct {
		Features []struct {
			Properties struct {
				Name   string `json:"name"`
				Street string `json:"street"`
				City   string `json:"city"`
			} `json:"properties"`
		} `json:"features"`
	}
	if json.Unmarshal(body, &r) != nil || len(r.Features) == 0 {
		return ""
	}
	p := r.Features[0].Properties
	if p.Name != "" && p.Name != p.City {
		return p.Name
	}
	return p.Street
}

func firstOf(m map[string]string, keys ...string) string {
	for _, k := range keys {
		if v := m[k]; v != "" {
			return v
		}
	}
	return ""
}

// CachedDetail is the street or landmark of a cell, "" when unknown.
func CachedDetail(app core.App, cell string) string {
	if cell == "" {
		return ""
	}
	var data string
	if err := app.DB().NewQuery("SELECT data FROM geo_cache WHERE cell = {:c}").Bind(dbx.Params{"c": cell}).Row(&data); err != nil {
		return ""
	}
	var d struct {
		Detail string `json:"detail"`
	}
	_ = json.Unmarshal([]byte(data), &d)
	return d.Detail
}
