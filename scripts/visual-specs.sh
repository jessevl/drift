#!/usr/bin/env bash
# Prints which screenshot specs (frontend/e2e, @visual) cover the paths changed against main, for `make visual-check` and
# `make visual-update` (scripts/e2e-visual.sh --changed). Output: the word ALL (run every visual spec), the word NONE
# (nothing visual changed), or one spec path per line, relative to frontend/ (e2e/drive-visual.spec.ts).
#
# The mapping is by name: a change under frontend/src/features/<area>/ selects the visual specs whose name starts with the area
# (singular or plural: pages -> pages-visual, page-versions-visual; tasks -> tasks-visual; smart -> smart-visual,
# smart-places-visual). The drive area also selects the Photos, Memories and Albums specs, whose snapshots live in Drive. A
# changed visual spec selects itself. Anything else that can change what a page looks like (the shell, styles, shared
# components, the editor, the backend, the baselines' own tooling) or an area without a spec of its name (auth, settings, ...)
# is "unsure", and unsure means ALL. Changes that cannot alter a screenshot (docs, markdown, unit tests, the other e2e specs) are ignored.
# Compared with the merge base of HEAD and main (origin/main when there is no local main), including uncommitted and new files.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

base_ref=main
git rev-parse --verify -q "$base_ref" > /dev/null || base_ref=origin/main
base="$(git merge-base HEAD "$base_ref")"
changed="$( { git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u)"

all_visual="$(cd frontend && ls e2e/*-visual.spec.ts)"
selected=""
unsure=0
select_area() { # area: add the specs named after it, or say that none exists
  local area="$1" singular="${1%s}" found=0 spec name
  for spec in $all_visual; do
    name="$(basename "$spec" -visual.spec.ts)"
    if [[ "$name" == "$area" || "$name" == "$area-"* || "$name" == "$singular" || "$name" == "$singular-"* ]]; then
      selected+="$spec"$'\n'; found=1
    fi
  done
  if [[ "$area" == drive ]]; then
    selected+=$'e2e/photos.spec.ts\ne2e/memories.spec.ts\ne2e/albums.spec.ts\n'; found=1
  fi
  [[ "$found" == 1 ]] || unsure=1
}

while IFS= read -r path; do
  [[ -n "$path" ]] || continue
  case "$path" in
    *.md|docs/*|frontend/e2e/__screenshots__/*) ;;
    frontend/e2e/*-visual.spec.ts) selected+="${path#frontend/}"$'\n' ;;
    frontend/e2e/visual-helpers.ts|frontend/e2e/*-hidden.css|frontend/e2e/ports.ts|frontend/e2e/global.setup.ts|frontend/e2e/hygiene.setup.ts|frontend/playwright.config.ts|scripts/e2e*.sh|scripts/visual-specs.sh) unsure=1 ;;
    frontend/e2e/*|*.test.ts|*.test.tsx) ;;
    frontend/src/features/*/*) area="${path#frontend/src/features/}"; select_area "${area%%/*}" ;;
    *) unsure=1 ;;
  esac
done <<< "$changed"

if [[ "$unsure" == 1 ]]; then echo ALL
elif [[ -z "$selected" ]]; then echo NONE
else printf '%s' "$selected" | sort -u
fi
