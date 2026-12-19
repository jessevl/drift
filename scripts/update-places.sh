#!/usr/bin/env bash
# Rebuilds backend/internal/places/{cities.tsv.gz,countries.tsv} from GeoNames (CC BY 4.0, https://www.geonames.org).
# Run by hand when the dataset should be refreshed; the app never fetches it at runtime.
# cities.tsv.gz columns: name, country code, latitude, longitude, population, geonameId, admin1 code (cities15000, name = UTF-8 "name" column).
# countries.tsv columns: country code, English name, geonameId. The polygons and region names come from scripts/build-geodata.go.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$here/backend/internal/places"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -sSfL -o "$tmp/c.zip" https://download.geonames.org/export/dump/cities15000.zip
curl -sSfL -o "$tmp/countryInfo.txt" https://download.geonames.org/export/dump/countryInfo.txt
unzip -o -q "$tmp/c.zip" -d "$tmp"
awk -F'\t' '{ printf "%s\t%s\t%.4f\t%.4f\t%d\t%d\t%s\n", $2, $9, $5, $6, $15, $1, $11 }' "$tmp/cities15000.txt" | LC_ALL=C sort | gzip -9n > "$out/cities.tsv.gz"
grep -v '^#' "$tmp/countryInfo.txt" | awk -F'\t' '{ print $1 "\t" $5 "\t" $17 }' | LC_ALL=C sort > "$out/countries.tsv"
echo "wrote $out/cities.tsv.gz and countries.tsv"
