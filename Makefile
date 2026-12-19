# Drift Makefile
# Based on planneer@a73f6b2:Makefile
#
# `make check` is what must pass before any commit (see AGENTS.md).

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "dev")
DOCKER_IMAGE = drift

.PHONY: dev frontend-dev backend-dev check check-frontend check-frontend-test check-backend check-scripts looks-sheet looks-import looks-limits e2e e2e-visual e2e-visual-update visual-check visual-update bench gen clean \
        docker-build docker-run docker-stop restore-drill backend-build frontend-install

dev:
	./scripts/dev.sh

frontend-dev: frontend-install
	cd frontend && npm run dev

backend-dev:
	cd backend && DRIFT_DEV=true go run ./cmd/drift serve

# Reinstall only when the lockfile changed.
frontend-install: frontend/node_modules/.package-lock.json

frontend/node_modules/.package-lock.json: frontend/package-lock.json
	cd frontend && npm ci

backend-build:
	cd backend && CGO_ENABLED=0 go build -ldflags "-s -w -X main.Version=$(VERSION)" -o drift ./cmd/drift

# `make check` runs the four parts two at a time, like CI's parallel jobs (.github/workflows/ci.yml), so both always check
# the same things. Each part's output is printed whole when it ends (--output-sync). CHECK_JOBS=4 is faster, but on a
# busy machine the 100,000-row CSV test may then miss its time limit; CHECK_JOBS=1 runs the parts in turn.
CHECK_JOBS ?= 2
check:
	@$(MAKE) --no-print-directory -j$(CHECK_JOBS) --output-sync=target check-frontend check-frontend-test check-backend check-scripts

check-frontend: frontend-install
	cd frontend && npm run typecheck
	cd frontend && npm run lint
	cd frontend && npm run knip
	@# `npm run build` would type-check a second time.
	cd frontend && npx vite build

# VITEST_ARGS lets CI split the suite (`--shard=1/2`).
check-frontend-test: frontend-install
	cd frontend && npx vitest run $(VITEST_ARGS)

check-backend:
	@out=$$(cd backend && gofmt -l .); if [ -n "$$out" ]; then echo "gofmt needed:"; echo "$$out"; exit 1; fi
	cd backend && go vet ./...
	cd backend && go run honnef.co/go/tools/cmd/staticcheck@2026.2.2 -checks U1000 ./...
	cd backend && go test ./...

check-scripts:
	node --test "scripts/*.test.mjs"
	./scripts/check-generated.sh

e2e: frontend-install backend-build
	cd frontend && npx playwright install chromium
	./scripts/e2e.sh

# The screenshot tests (@visual) run only in the Playwright Docker image, against servers on the host (scripts/e2e-visual.sh pins the image).
# `make e2e` skips them. e2e-visual-update rewrites the baselines: look at the diff in git and in playwright-report before committing.
e2e-visual: frontend-install backend-build
	./scripts/e2e-visual.sh compare

e2e-visual-update: frontend-install backend-build
	./scripts/e2e-visual.sh update

# The same pass (same Docker image) for only the visual specs that cover the paths changed against main; unsure means all of them
# (scripts/visual-specs.sh). visual-update rewrites those baselines: look at the diff before committing.
visual-check: frontend-install backend-build
	./scripts/e2e-visual.sh compare --changed

visual-update: frontend-install backend-build
	./scripts/e2e-visual.sh update --changed

# Builds backend/.bench (1M items, about two minutes) on the first run; delete it to rebuild.
bench:
	cd backend && go test -tags bench -run 'Test' -bench . -benchtime 5x -timeout 60m ./internal/bench/ ./internal/memories/ ./internal/albums/

gen:
	node scripts/gen-types.mjs

# The photo editor's film looks on every fixture with their guardrail checks, for review (LOOKS_SHEET overrides the path).
LOOKS_SHEET ?= $(CURDIR)/looks-sheet.html
looks-sheet: frontend-install
	cd frontend && LOOKS_SHEET_OUT=$(LOOKS_SHEET) npx vitest run --project node src/items/edit/photo/engine/looksSheet.test.ts
	@echo "Wrote $(LOOKS_SHEET)"

# Converts the chosen EmulsionPresets Lightroom presets (third_party/emulsion-presets) into shared/looks/*.json, then regenerates.
looks-import:
	node scripts/looks-import.mjs
	node scripts/gen-types.mjs

# Measures every film look on the fixtures again and rewrites its own guardrail limits (after a deliberate change; review the diff).
looks-limits: frontend-install
	cd frontend && LOOKS_LIMITS_UPDATE=1 npx vitest run --project node src/items/edit/photo/engine/looks.test.ts

docker-build:
	docker build --build-arg VERSION=$(VERSION) -t $(DOCKER_IMAGE):$(VERSION) -t $(DOCKER_IMAGE):latest .

docker-run:
	docker run -d --name drift -p 8090:8090 -v drift-data:/app/pb_data $(DOCKER_IMAGE):latest

docker-stop:
	docker stop drift || true
	docker rm drift || true

# Fills a container, backs it up, restores into a fresh one and compares counts and checksums (needs Docker; see the script).
restore-drill:
	./scripts/restore-drill.sh

clean:
	cd backend && go clean && rm -f drift
	rm -rf frontend/dist frontend/coverage frontend/test-results frontend/playwright-report frontend/.e2e-data* frontend/.e2e-dist*
