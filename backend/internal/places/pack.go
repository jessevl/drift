// @file pack.go
// @description Tier 2: the `places` data pack. Its manifest (GeoNames cities1000 and alternateNamesV2, upstream URLs with pinned SHA-256), the processor that filters the alternate names to the chosen languages (names.<lang>.tsv.gz), and the loader that swaps the pack's city table in for the embedded one.
// Used by: internal/server (registers the pack and calls Reload on install and remove), the geo-relabel job.
//
// GeoNames (CC BY 4.0, https://www.geonames.org). The upstream dumps are rebuilt every day, so neither file can be pinned
// by size or digest: both are marked Unpinned and verified by a size range and by CheckFile, which parses what was
// downloaded. The SHA-256 Drift computed is recorded in the packs row. Offline, put the files named here in DRIFT_PACKS_DIR.
package places

import (
	"archive/zip"
	"bufio"
	"compress/gzip"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"drift/internal/packs"
)

// PackName is the pack's name in the packs table.
const PackName = "places"

const (
	citiesZip   = "cities1000.zip"
	alternateZP = "alternateNamesV2.zip"
)

// PackLanguages are the languages an install may ask for.
var PackLanguages = []string{"de", "fr", "es", "it", "pt", "nl", "pl", "sv", "ru", "tr", "ja", "ko", "zh", "ar", "he", "el", "cs", "hu", "uk"}

// PackManifest is the manifest of the places pack.
func PackManifest() packs.Manifest {
	return packs.Manifest{
		Name:        PackName,
		Title:       "More places, in your language",
		Description: "GeoNames: towns over 1,000 people and local names",
		Version:     "1",
		Licence:     "CC BY 4.0",
		Attribution: "Place names: GeoNames (geonames.org), CC BY 4.0",
		Languages:   PackLanguages,
		Files: []packs.File{
			{Name: citiesZip, URL: "https://download.geonames.org/export/dump/cities1000.zip",
				Unpinned: true, Size: 11091499, MinSize: 4 << 20, MaxSize: 64 << 20},
			// Only fetched when languages are chosen; reduced to names.<lang>.tsv.gz and deleted.
			{Name: alternateZP, URL: "https://download.geonames.org/export/dump/alternateNamesV2.zip",
				Unpinned: true, Size: 205195024, MinSize: 80 << 20, MaxSize: 1 << 30, Needs: "languages", Transient: true},
		},
	}
}

// Plausible row counts of the daily dumps (cities1000 has about 170,000 rows; the alternate names about 15 million).
// Variables so the tests can use small fixtures.
var (
	minCityRows     = 100000
	minAlternateRow = 1000000
)

// CheckFile is the pack's content check of an unpinned download: the zip must hold the expected table with the expected
// columns and a plausible number of rows, so a captive-portal page or a truncated file never installs.
func CheckFile(f packs.File, path string) error {
	switch f.Name {
	case citiesZip:
		cities, err := readCities(path)
		if err != nil {
			return err
		}
		if len(cities) < minCityRows {
			return fmt.Errorf("only %d places, expected at least %d", len(cities), minCityRows)
		}
		for _, c := range cities {
			if c.Lat < -90 || c.Lat > 90 || c.Lon < -180 || c.Lon > 180 || len(c.CountryISO) != 2 {
				return fmt.Errorf("place %d has an implausible position or country", c.GeonameID)
			}
		}
		return nil
	case alternateZP:
		return checkAlternate(path)
	}
	return fmt.Errorf("unknown file %s", f.Name)
}

// checkAlternate streams the whole alternate-names table (it is read once anyway by the processor) and counts rows.
func checkAlternate(path string) error {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return fmt.Errorf("open %s: %w", path, err)
	}
	defer zr.Close()
	for _, f := range zr.File {
		if f.Name != "alternateNamesV2.txt" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		defer rc.Close()
		sc := bufio.NewScanner(rc)
		sc.Buffer(make([]byte, 1<<20), 1<<20)
		rows := 0
		for sc.Scan() {
			cols := strings.Split(sc.Text(), "\t")
			if len(cols) < 8 {
				return fmt.Errorf("row %d has %d columns, expected at least 8", rows+1, len(cols))
			}
			if _, err := strconv.Atoi(cols[1]); err != nil {
				return fmt.Errorf("row %d has no geoname id", rows+1)
			}
			rows++
		}
		if err := sc.Err(); err != nil {
			return err
		}
		if rows < minAlternateRow {
			return fmt.Errorf("only %d names, expected at least %d", rows, minAlternateRow)
		}
		return nil
	}
	return fmt.Errorf("%s has no alternateNamesV2.txt", alternateZP)
}

// readCities parses the GeoNames table inside a cities zip.
func readCities(path string) ([]Place, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", path, err)
	}
	defer zr.Close()
	for _, f := range zr.File {
		if !strings.HasSuffix(f.Name, ".txt") {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		var out []Place
		sc := bufio.NewScanner(rc)
		sc.Buffer(make([]byte, 1<<20), 1<<20)
		for sc.Scan() {
			f := strings.Split(sc.Text(), "\t")
			if len(f) < 15 {
				continue
			}
			lat, e1 := strconv.ParseFloat(f[4], 64)
			lon, e2 := strconv.ParseFloat(f[5], 64)
			if e1 != nil || e2 != nil {
				continue
			}
			id, _ := strconv.Atoi(f[0])
			pop, _ := strconv.Atoi(f[14])
			out = append(out, Place{City: f[1], CountryISO: f[8], Country: countryNames[f[8]], Lat: lat, Lon: lon, Population: pop, GeonameID: id, Admin1: f[10]})
		}
		return out, sc.Err()
	}
	return nil, fmt.Errorf("%s has no table", path)
}

// BuildNames is the pack's processor: it keeps, from the alternate names, one name per language for every city of the
// pack, every region and every country, and writes names.<lang>.tsv.gz ("geonameId<TAB>name").
func BuildNames(ctx context.Context, dir string, _ packs.Manifest, o packs.Options) error {
	if len(o.Languages) == 0 {
		return nil
	}
	cities, err := readCities(filepath.Join(dir, citiesZip))
	if err != nil {
		return err
	}
	want := make(map[int]bool, len(cities)+4000)
	for _, c := range cities {
		want[c.GeonameID] = true
	}
	for _, id := range geo().admin1ID {
		want[id] = true
	}
	countryByID := make(map[int]bool, len(countryIDs))
	for _, id := range countryIDs {
		want[id] = true
		countryByID[id] = true
	}
	langs := map[string]bool{}
	for _, l := range o.Languages {
		langs[l] = true
	}

	zr, err := zip.OpenReader(filepath.Join(dir, alternateZP))
	if err != nil {
		return fmt.Errorf("open %s: %w", alternateZP, err)
	}
	defer zr.Close()
	type pick struct {
		name  string
		score int
	}
	best := map[string]map[int]pick{}
	for l := range langs {
		best[l] = map[int]pick{}
	}
	for _, f := range zr.File {
		if f.Name != "alternateNamesV2.txt" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		sc := bufio.NewScanner(rc)
		sc.Buffer(make([]byte, 1<<20), 1<<20)
		n := 0
		for sc.Scan() {
			if n++; n%200000 == 0 {
				if err := ctx.Err(); err != nil {
					rc.Close()
					return err
				}
			}
			cols := strings.Split(sc.Text(), "\t")
			if len(cols) < 8 || !langs[cols[2]] || cols[6] == "1" || cols[7] == "1" || cols[3] == "" {
				continue
			}
			id, err := strconv.Atoi(cols[1])
			if err != nil || !want[id] {
				continue
			}
			score := 0
			if cols[4] == "1" {
				score += 2
			}
			if cols[5] == "1" {
				// A short name is "Germany" where the preferred one is "Federal Republic of Germany": right for countries only.
				if countryByID[id] {
					score += 3
				} else {
					score--
				}
			}
			if cur, ok := best[cols[2]][id]; !ok || score > cur.score {
				best[cols[2]][id] = pick{cols[3], score}
			}
		}
		rc.Close()
		if err := sc.Err(); err != nil {
			return fmt.Errorf("read alternate names: %w", err)
		}
	}
	for l, m := range best {
		ids := make([]int, 0, len(m))
		for id := range m {
			ids = append(ids, id)
		}
		sort.Ints(ids)
		out, err := os.Create(filepath.Join(dir, "names."+l+".tsv.gz"))
		if err != nil {
			return err
		}
		zw := gzip.NewWriter(out)
		bw := bufio.NewWriter(zw)
		for _, id := range ids {
			fmt.Fprintf(bw, "%d\t%s\n", id, m[id].name)
		}
		if err := bw.Flush(); err != nil {
			out.Close()
			return err
		}
		if err := zw.Close(); err != nil {
			out.Close()
			return err
		}
		if err := out.Close(); err != nil {
			return err
		}
	}
	return nil
}

// readNames loads every names.<lang>.tsv.gz of a pack directory.
func readNames(dir string) map[string]map[int]string {
	out := map[string]map[int]string{}
	files, _ := filepath.Glob(filepath.Join(dir, "names.*.tsv.gz"))
	for _, path := range files {
		lang := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(path), "names."), ".tsv.gz")
		fh, err := os.Open(path)
		if err != nil {
			continue
		}
		zr, err := gzip.NewReader(fh)
		if err != nil {
			fh.Close()
			continue
		}
		m := map[int]string{}
		sc := bufio.NewScanner(zr)
		sc.Buffer(make([]byte, 1<<16), 1<<20)
		for sc.Scan() {
			idS, name, ok := strings.Cut(sc.Text(), "\t")
			if id, err := strconv.Atoi(idS); ok && err == nil {
				m[id] = name
			}
		}
		fh.Close()
		out[lang] = m
	}
	return out
}

// UsePack makes the installed pack in dir the city table (and its languages the label languages).
func UsePack(dir, version string) error {
	cities, err := readCities(filepath.Join(dir, citiesZip))
	if err != nil {
		return err
	}
	t := build(cities)
	t.names = readNames(dir)
	active.Store(t)
	langs := make([]string, 0, len(t.names))
	for l := range t.names {
		langs = append(langs, l)
	}
	sort.Strings(langs)
	packVersion.Store(PackName + "@" + version + ":" + strings.Join(langs, ","))
	return nil
}

// UseBundled goes back to the embedded table.
func UseBundled() {
	active.Store(nil)
	packVersion.Store("")
}

// Reload syncs the table in use with the packs service: the pack when installed, the embedded table otherwise.
func Reload(svc *packs.Service) error {
	dir, _, ok := svc.Dir(PackName)
	if !ok {
		UseBundled()
		return nil
	}
	m, _ := svc.Manifest(PackName)
	if err := UsePack(dir, m.Version); err != nil {
		UseBundled()
		return err
	}
	return nil
}
