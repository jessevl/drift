#!/usr/bin/env bash
# Starts one e2e backend on a fresh data directory: seeds the seed user (the scale workspace only on request), imports the
# fixture Planneer workspace, serves the API and a copy of the production build in frontend/dist (built by scripts/e2e.sh),
# the way the container serves it. Every backend has its own data directory and dist copy, named by its port.
# Used by: frontend/playwright.config.ts (webServer, `make e2e`: one backend per worker) and scripts/e2e-visual.sh (the visual
# pass starts one on the host).
# Seed mode (second argument, default small): scale = the seed user with 56,000 items and a 50,000-item folder (the `scale`
# project; E2E_SEED_SCALE=1 in the config asks for it); small = the seed user with a handful of items (photos, memories and albums
# make their own workspace and need only the user); none = no seed user (the workers that never use it).
# The fixture workspace is imported before the server starts (the importer creates the demo user it needs), so
# planneer-import.spec.ts finds it as the second workspace of the demo user. Run from frontend/.
set -euo pipefail
port="${1:?usage: e2e-backend.sh <port> [scale|small|none]}"
seed="${2:-small}"
data=".e2e-data-$port"
dist=".e2e-dist-$port"
rm -rf "$data" "$dist"
# A copy, so a spec that changes the served files (or a rebuild while the run goes on) touches only this backend.
cp -R dist "$dist"
password="${E2E_SEED_PASSWORD:-drift-e2e-seed}"
case "$seed" in
  scale) ../backend/drift seed-drive --dir="$data" --items 56000 --wide-folder 50000 --big-subtree 0 --password "$password" ;;
  small) ../backend/drift seed-drive --dir="$data" --items 50 --wide-folder 10 --big-subtree 0 --password "$password" ;;
  none) ;;
  *) echo "e2e-backend: unknown seed mode $seed" >&2; exit 2 ;;
esac
export DRIFT_FRONTEND_DIR="$PWD/$dist" DRIFT_DEMO=1 DRIFT_DEMO_PASSWORD="${E2E_TEST_PASSWORD:-drift-e2e-demo}" DRIFT_DOC_SNAPSHOT_IDLE=2s
# The suite apps Yard would have installed: the rail shows its app switcher (suite-switcher.spec.ts).
export DRIFT_SUITE_APPS="Yard=https://yard.example.test,Harbour=https://harbour.example.test"
../backend/drift import-planneer --dir="$data" --source=../backend/internal/importer/testdata/planneer --user=demo@drift.example --workspace="Planneer import" > /dev/null
exec ../backend/drift serve --http="127.0.0.1:${port}" --dir="$data"
