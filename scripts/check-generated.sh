#!/usr/bin/env bash
# check-generated.sh — Fails if the generated registries differ from what shared/item-types.json produces.
#
# Regenerates into a temporary copy of the inputs and diffs the result against the committed files.
# DRIFT_ROOT overrides the repository root (used by scripts/gen-types.test.mjs).

set -euo pipefail

ROOT="${DRIFT_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/gen-types.mjs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/shared"
cp "$ROOT/shared/item-types.json" "$ROOT/shared/item-types.schema.json" "$ROOT/shared/smart-fields.json" "$TMP/shared/"
files=(frontend/src/generated/itemTypes.ts backend/internal/types/generated.go frontend/src/generated/smartFields.ts backend/internal/smart/fields_generated.go)
if [ -f "$ROOT/shared/formula-functions.json" ]; then
    cp "$ROOT/shared/formula-functions.json" "$TMP/shared/"
    files+=(frontend/src/generated/formulaFunctions.ts backend/internal/bases/formula/manifest_generated.go)
fi
if [ -d "$ROOT/shared/looks" ]; then
    cp -r "$ROOT/shared/looks" "$TMP/shared/looks"
    files+=(frontend/src/generated/looks.ts)
fi
node "$SCRIPT" --root "$TMP" >/dev/null

status=0
for generated in "${files[@]}"; do
    if ! diff -u "$ROOT/$generated" "$TMP/$generated" >&2; then
        echo "check-generated: $generated is stale. Run \`make gen\` and commit the result." >&2
        status=1
    fi
done
exit $status
