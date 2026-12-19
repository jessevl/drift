#!/usr/bin/env bash
# dev.sh — Start both frontend and backend dev servers
# Based on planneer@a73f6b2:scripts/dev.sh
#
# Frontend: http://localhost:3000  (Vite, proxies /api and /_ to the backend)
# Backend:  http://localhost:8090  (PocketBase)
#
# Usage: ./scripts/dev.sh   (or: make dev)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"

if [[ ! -x "$FRONTEND_DIR/node_modules/.bin/vite" ]]; then
    echo "Frontend dependencies not found. Installing..."
    (cd "$FRONTEND_DIR" && npm ci)
fi

# Stop both servers. The trap is cleared first so `kill 0` (which signals this
# script too) cannot re-enter it.
cleanup() {
    trap - EXIT INT TERM
    echo ""
    echo "Shutting down..."
    kill 0 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "═══════════════════════════════════════"
echo "  Drift Development Server"
echo "═══════════════════════════════════════"
echo ""
echo "  Frontend: http://localhost:3000"
echo "  Backend:  http://localhost:8090"
echo "  Admin:    http://localhost:8090/_/"
echo ""

echo "Starting backend..."
(cd "$ROOT_DIR/backend" && DRIFT_DEV=true go run ./cmd/drift serve) &

echo "Starting frontend..."
(cd "$FRONTEND_DIR" && npm run dev) &

# Plain `wait` only: macOS ships bash 3.2, which has no `wait -n`.
wait
