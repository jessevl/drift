//go:build bench

// @file bench_test.go
// @description The memories budgets on 300,000 photos: generation under 10 s, GET /api/memories under 50 ms (ETag miss, then 304). Run with `make bench` (build tag `bench`); it builds its own workspace with a recursive insert, so it does not need the 1M seed.
package memories_test

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/memories"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

const benchPhotos = 300_000

func TestMemoryBudgets300kPhotos(t *testing.T) {
	was := memories.Now
	memories.Now = func() time.Time { return now }
	defer func() { memories.Now = was }()
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			memories.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	user := testutil.CreateUser(t, s.App, "bench@example.com")
	ws := testutil.CreateWorkspace(t, s.App, user, "Bench")
	token := testutil.Token(t, user)

	// 300k photos over eight years, 5% geotagged around "home" and a trip every few months, 3% screenshots.
	started := time.Now()
	_, err := s.App.DB().NewQuery(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {:n})
		INSERT INTO items (id, workspace, type, parent, name, path, mime, takenAt, thumbHash, lat, lon, meta, deleted, hidden, created, updated)
		SELECT printf('b%014d', i), {:ws}, 'file', '', printf('p%d.jpg', i), printf('/p%d.jpg', i), 'image/jpeg',
			strftime('%Y-%m-%d %H:%M:%f', '2019-01-01', printf('+%d seconds', (i * 937) % 252460800)) || 'Z',
			printf('h%d', i % 5000),
			CASE WHEN i % 20 = 0 THEN CASE WHEN (i / 20) % 40 = 0 THEN 38.72 + (i % 7) * 0.01 ELSE 52.37 + (i % 5) * 0.01 END ELSE 0 END,
			CASE WHEN i % 20 = 0 THEN CASE WHEN (i / 20) % 40 = 0 THEN -9.14 ELSE 4.9 END ELSE 0 END,
			CASE WHEN i % 33 = 0 THEN '{"screenshot":1}' ELSE '{}' END, '', 0, '', ''
		FROM n`).Bind(map[string]any{"n": benchPhotos, "ws": ws.Id}).Execute()
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("built %d photos in %v", benchPhotos, time.Since(started).Round(time.Millisecond))

	started = time.Now()
	if err := memories.Generate(s.App, ws.Id, now); err != nil {
		t.Fatal(err)
	}
	gen := time.Since(started)
	t.Logf("generation: %v (budget 10s)", gen.Round(time.Millisecond))
	if gen > 10*time.Second {
		t.Errorf("generation took %v", gen)
	}

	started = time.Now()
	rec := s.Do(testutil.Request{Method: "GET", URL: "/api/memories?workspace=" + ws.Id, Token: token})
	list := time.Since(started)
	t.Logf("GET /api/memories: %v (budget 50ms), status %d", list.Round(time.Microsecond), rec.Code)
	if rec.Code != http.StatusOK || list > 50*time.Millisecond {
		t.Errorf("list: %d in %v", rec.Code, list)
	}
	var n int
	_ = s.App.DB().NewQuery("SELECT COUNT(*) FROM memories").Row(&n)
	t.Log(fmt.Sprintf("%d memories generated", n))
}
