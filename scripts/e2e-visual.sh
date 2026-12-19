#!/usr/bin/env bash
# Runs the screenshot tests (tests tagged @visual) in the official Playwright Docker image, the one platform whose
# rendering the baselines in frontend/e2e/__screenshots__ are made on. `make e2e-visual` compares; `make e2e-visual-update`
# (argument: update) regenerates them. A second argument --changed (`make visual-check`, `make visual-update`) runs only the visual
# specs that cover the paths changed against main (scripts/visual-specs.sh; when unsure, all), in this same image.
#
# Dependency projects (setup, chromium, hygiene) run whole whatever --grep says, so E2E_SKIP_FUNCTIONAL=1 empties the functional chromium project.
# Only the browser runs in the container. The backend runs on the host and serves the production build, as `make e2e` has it, and
# the container shares the host's network (--network host, so Linux or a Linux CI runner; Docker Desktop on macOS does not
# support it). Node modules: the host's node_modules may hold binaries for another OS (macOS), so the container installs its
# own with `npm ci` into the named volume drift-e2e-node-modules, redone when package-lock.json changes. Only the Playwright
# runner and axe need them there; the browsers come with the image.
#
# The image tag is pinned here and nowhere else. It must equal @playwright/test in frontend/package.json (checked below);
# bump both together, choosing a release at least two weeks old.
set -uo pipefail

PLAYWRIGHT_IMAGE="mcr.microsoft.com/playwright:v1.64.1-noble"

mode="${1:-compare}"
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/frontend"

wanted="$(node -p "require('./package.json').devDependencies['@playwright/test']")"
if [ "${PLAYWRIGHT_IMAGE##*:v}" != "${wanted}-noble" ]; then
  echo "e2e-visual: image ${PLAYWRIGHT_IMAGE} does not match @playwright/test ${wanted} in frontend/package.json" >&2
  exit 1
fi

args=(--grep @visual --workers=1 --retries=0 --project=setup --project=chromium --project=hygiene --project=visual --project=photos --project=memories)
case "$mode" in
  compare) ;;
  update) args+=(--update-snapshots=changed) ;; # with a value: a bare flag would take the first spec path after it as its mode
  *) echo "usage: e2e-visual.sh [compare|update] [--changed]" >&2; exit 2 ;;
esac
if [ "${2:-}" = "--changed" ]; then
  specs="$(../scripts/visual-specs.sh)" || exit 1
  case "$specs" in
    ALL) echo "e2e-visual: running every visual spec (a changed path is not covered by one spec)" ;;
    NONE) echo "e2e-visual: no visual spec covers the changed paths; nothing to do"; exit 0 ;;
    *) echo "e2e-visual: running the visual specs for the changed paths:"; echo "$specs" | sed 's/^/  /'
       # The specs reach the container as arguments; the dependency projects (setup, hygiene) run whole whatever they are.
       while IFS= read -r spec; do args+=("$spec"); done <<< "$specs" ;;
  esac
fi

backend_port="${E2E_BACKEND_PORT:-8090}"
pids=()
cleanup() {
  # Each server leads its own process group (setsid), so npm's and the shell's children go with it.
  for pid in "${pids[@]}"; do kill -- "-$pid" 2>/dev/null; done
}
trap cleanup EXIT

wait_for() { # url, seconds
  for _ in $(seq "$2"); do curl -fsS -o /dev/null "$1" 2>/dev/null && return 0; sleep 1; done
  echo "e2e-visual: $1 did not come up" >&2
  return 1
}

if curl -s -o /dev/null "http://localhost:${backend_port}"; then
  echo "e2e-visual: something already listens on port ${backend_port}; stop it or set E2E_BACKEND_PORT" >&2
  exit 1
fi

# The backend serves the production build, as for `make e2e`; E2E_SKIP_BUILD=1 reuses frontend/dist.
[[ "${E2E_SKIP_BUILD:-}" == 1 ]] || npm run build --silent || exit 1

setsid ../scripts/e2e-backend.sh "$backend_port" small > "${TMPDIR:-/tmp}/drift-e2e-backend.log" 2>&1 &
pids+=($!)
wait_for "http://localhost:${backend_port}/api/health" 300 || { tail -20 "${TMPDIR:-/tmp}/drift-e2e-backend.log"; exit 1; }

# One shell string, no user input in it; the container runs as root and hands the files it wrote back to the caller.
docker run --rm --network host --ipc=host --init \
  -v "$root":/work/drift \
  -v drift-e2e-node-modules:/work/drift/frontend/node_modules \
  -w /work/drift/frontend \
  -e OWNER="$(id -u):$(id -g)" -e PW_VISUAL=1 -e E2E_WORKERS=1 -e E2E_SKIP_FUNCTIONAL=1 -e E2E_EXTERNAL_SERVERS=1 -e E2E_BACKEND_PORT="$backend_port" \
  -e E2E_TEST_PASSWORD -e E2E_SEED_PASSWORD -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 -e HOME=/tmp \
  "$PLAYWRIGHT_IMAGE" \
  bash -c '
    set -u
    hash="$(sha256sum package-lock.json | cut -d" " -f1)"
    if [ "$(cat node_modules/.lock-hash 2>/dev/null)" != "$hash" ]; then
      find node_modules -mindepth 1 -delete
      npm ci --no-audit --no-fund && echo "$hash" > node_modules/.lock-hash || exit 1
    fi
    npx playwright test "$@"
    code=$?
    chown -R "$OWNER" e2e/__screenshots__ e2e/.auth playwright-report test-results 2>/dev/null
    exit $code
  ' bash "${args[@]}"
code=$?
exit "$code"
