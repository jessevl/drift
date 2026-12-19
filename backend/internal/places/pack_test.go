// @file pack_test.go
// @description The places pack: the manifest is valid, the processor keeps one name per language for the wanted ids, and an installed pack replaces the city table, localizes labels and goes away again.
package places

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"drift/internal/packs"
)

func zipOf(t *testing.T, path, name, body string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.Create(name)
	_, _ = w.Write([]byte(body))
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	f.Close()
}

func TestPackManifestIsValid(t *testing.T) {
	m := PackManifest()
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	files, total := m.Selected(packs.Options{})
	if len(files) != 1 || total != 11091499 {
		t.Errorf("without languages: %d files, %d bytes", len(files), total)
	}
	if files, _ := m.Selected(packs.Options{Languages: []string{"de"}}); len(files) != 2 {
		t.Errorf("with languages: %d files", len(files))
	}
}

// setUpPack writes a tiny pack: Sintra (not in the embedded table) and Lisbon, with German names.
func setUpPack(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	cities := "" +
		"2267057\tLisbon\tLisbon\t\t38.71667\t-9.13333\tP\tPPLC\tPT\t\t14\t\t\t\t517802\t\t\tEurope/Lisbon\t2020-01-01\n" +
		"2263303\tSintra\tSintra\t\t38.80291\t-9.38165\tP\tPPLA2\tPT\t\t14\t\t\t\t377835\t\t\tEurope/Lisbon\t2020-01-01\n" +
		"2740636\tMuseu\tMuseu\t\t38.9\t-9.9\tP\tPPL\tPT\t\t14\t\t\t\t1200\t\t\tEurope/Lisbon\t2020-01-01\n"
	zipOf(t, filepath.Join(dir, citiesZip), "cities1000.txt", cities)
	alt := "" +
		"1\t2267057\tde\tLissabon\t1\t\t\t\t\t\n" +
		"2\t2267057\tde\tLisboa (alt)\t\t\t1\t\t\t\n" + // colloquial: skipped
		"3\t2267057\tfr\tLisbonne\t1\t\t\t\t\t\n" +
		"4\t2264397\tde\tPortugal-DE\t1\t\t\t\t\t\n" + // the country
		"5\t2263303\tde\tCintra\t\t\t\t\t\t\n" +
		"6\t2263303\tde\tSintra-kurz\t\t1\t\t\t\t\n" + // short names rank lower
		"7\t999\tde\tNobody\t1\t\t\t\t\t\n" + // not a wanted id
		"8\t2267057\tes\tLisboa\t1\t\t\t\t\t\n" // language not asked
	zipOf(t, filepath.Join(dir, alternateZP), "alternateNamesV2.txt", alt)
	return dir
}

func TestBuildNamesAndUsePack(t *testing.T) {
	t.Cleanup(UseBundled)
	dir := setUpPack(t)
	if err := BuildNames(context.Background(), dir, PackManifest(), packs.Options{Languages: []string{"de", "fr"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "names.es.tsv.gz")); err == nil {
		t.Error("a language nobody asked for was written")
	}
	if err := UsePack(dir, "test"); err != nil {
		t.Fatal(err)
	}
	if Count() != 3 {
		t.Errorf("pack table has %d cities", Count())
	}
	if !strings.Contains(Version(), "places@test:de,fr") {
		t.Errorf("version %q", Version())
	}

	// A village the embedded table lacks now names the photo (it was "Near ..." before), in the pack's source.
	r := mustLocate(t, 38.9, -9.9)
	if r.Source != SourcePack || r.GeonameID != 2740636 || r.Level != LevelCity {
		t.Fatalf("Museu: %+v", r)
	}
	if got := r.Label("", FormDay, ""); got != "Museu, Portugal" {
		t.Errorf("english: %q", got)
	}
	if got := r.Label("de", FormDay, ""); got != "Museu, Portugal-DE" {
		t.Errorf("german: %q", got) // the city has no German name (English), the country does
	}
	if got := (Ref{GeonameID: 2263303, CC: "PT", Level: LevelCity}).Label("de", FormCity, ""); got != "Cintra" {
		t.Errorf("preferred, non-short name: %q", got)
	}
	lis := mustLocate(t, 38.7167, -9.1333)
	if got := lis.Label("de", FormCity, ""); got != "Lissabon" {
		t.Errorf("Lissabon: %q", got)
	}
	if got := lis.Label("fr", FormCity, ""); got != "Lisbonne" {
		t.Errorf("Lisbonne: %q", got)
	}
	if got := lis.Label("es", FormCity, ""); got != "Lisbon" {
		t.Errorf("a language without names falls back to English: %q", got)
	}

	if PickLanguage("nl,de;q=0.8,fr;q=0.9") != "fr" || PickLanguage("en-US,en;q=0.9") != "" || PickLanguage("") != "" || PickLanguage("de-AT") != "de" {
		t.Error("PickLanguage")
	}

	// The pack goes away: refs made with it still read, degraded to what the embedded data knows.
	UseBundled()
	if PickLanguage("de") != "" {
		t.Error("a removed pack still offers its languages")
	}
	if got := r.Label("", FormDay, ""); got != "Portugal" && !strings.HasSuffix(got, ", Portugal") {
		t.Errorf("degraded label %q", got)
	}
}

func TestCheckFileValidatesContent(t *testing.T) {
	old := minCityRows
	t.Cleanup(func() { minCityRows = old })
	dir := setUpPack(t)
	minCityRows = 3
	if err := CheckFile(packs.File{Name: citiesZip}, filepath.Join(dir, citiesZip)); err != nil {
		t.Errorf("a good table: %v", err)
	}
	minCityRows = 4
	if err := CheckFile(packs.File{Name: citiesZip}, filepath.Join(dir, citiesZip)); err == nil {
		t.Error("too few rows accepted")
	}
	html := filepath.Join(dir, "portal.zip")
	if err := os.WriteFile(html, []byte("<html>sign in to the wifi</html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := CheckFile(packs.File{Name: citiesZip}, html); err == nil {
		t.Error("a non-zip was accepted")
	}
	oldAlt := minAlternateRow
	t.Cleanup(func() { minAlternateRow = oldAlt })
	minAlternateRow = 8
	if err := CheckFile(packs.File{Name: alternateZP}, filepath.Join(dir, alternateZP)); err != nil {
		t.Errorf("a good alternate table: %v", err)
	}
	zipOf(t, filepath.Join(dir, "bad.zip"), "alternateNamesV2.txt", "only\ttwo\n")
	if err := CheckFile(packs.File{Name: alternateZP}, filepath.Join(dir, "bad.zip")); err == nil {
		t.Error("a malformed alternate table was accepted")
	}
}
