#!/usr/bin/env bash
# Runs the Playwright suite for `make e2e` with one local retry per test, in two passes on a fresh backend each.
# Pass 1 is the functional and snapshot projects (chromium, hygiene, visual, photos, memories, chrome). Pass 2 is the heavy
# ones (uploads, previews, whiteboards, pwa, scale): they load the machine and leave bytes in the storage meter that the
# snapshots show, so they run after, alone (--workers=1 runs the projects in the order playwright.config.ts lists them).
# Every pass starts one backend per Playwright worker (frontend/e2e/ports.ts, scripts/e2e-backend.sh), each with its own data
# directory, so parallel specs never share a demo user's tasks. Only the heavy pass seeds the 56,000-item scale workspace
# (E2E_SEED_SCALE=1; the `scale` project is the only one that reads it), and it runs with one backend (E2E_WORKERS=1).
# Environment: E2E_BACKEND_PORT (first backend port, default 8090; the others follow), E2E_WORKERS (default 4), E2E_RETRIES (default 1).
# Ordering is done here, not with project dependencies, because Playwright skips every dependent of a failed project: a
# snapshot diff must not hide the heavy projects. The only dependency chain left is chromium -> hygiene -> visual; when a
# flake in chromium skips hygiene and visual, a third run repeats those on a fresh backend with the functional project
# emptied (E2E_SKIP_FUNCTIONAL=1). The script exits non-zero when any run failed.
set -uo pipefail
cd "$(dirname "$0")/../frontend"

# The backend serves the production build (scripts/e2e-backend.sh), as the container does; E2E_SKIP_BUILD=1 reuses frontend/dist.
if [[ "${E2E_SKIP_BUILD:-}" != 1 ]]; then
  npm run build --silent || exit 1
fi

retries="${E2E_RETRIES:-1}"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
status=0

npx playwright test --retries="$retries" --project=setup --project=chromium --project=hygiene --project=visual \
  --project=photos --project=memories --project=chrome 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
[ "$code" -ne 0 ] && status=$code

if [ "$code" -ne 0 ] && grep -q "did not run" "$log"; then
  echo "e2e: some projects were skipped after a failure; running them with the functional project emptied"
  E2E_WORKERS=1 E2E_SKIP_FUNCTIONAL=1 npx playwright test --retries="$retries" --project=setup --project=chromium --project=hygiene --project=visual || status=$?
fi

echo "e2e: heavy projects (uploads, previews, whiteboards, pwa, scale), one worker, in order"
E2E_WORKERS=1 E2E_SEED_SCALE=1 npx playwright test --retries="$retries" --workers=1 --project=setup --project=uploads --project=previews \
  --project=whiteboards --project=pwa --project=scale || status=$?
exit "$status"
