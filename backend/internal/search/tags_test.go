// @file tags_test.go
// @description Tests that search finds items by their tags: a tag match comes after the name matches and before matches inside text, ignores case, takes a plural or a typed prefix, carries a highlighted "Tagged" line, keeps to the scope, and leaves trashed items and short queries out.
package search_test

import (
	"net/url"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/types"
)

func (w *world) tag(rec *core.Record, tags ...string) {
	w.t.Helper()
	rec.Set("tags", tags)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatal(err)
	}
}

func TestTagsFindItemsAfterNameMatches(t *testing.T) {
	w := newWorld(t)
	recipes := w.item("", "Recipes", types.TypeFolder)
	w.tag(w.page(recipes.Id, "Pancakes.dpage", "flour and eggs"), "recipe")
	w.tag(w.page(recipes.Id, "Dal.dpage", "lentils"), "Recipe", "dinner")
	w.tag(w.page("", "Standup.dpage", "notes"), "work")
	w.page("", "Cookbook.dpage", "my favourite recipe is soup")
	gone := w.page(recipes.Id, "Old.dpage", "")
	w.tag(gone, "recipe")
	if _, err := items.SoftDelete(w.s.App, gone.Id); err != nil {
		t.Fatal(err)
	}

	_, res := w.search(w.token, url.Values{"q": {"recipe"}})
	var order, matches []string
	for _, it := range res.Items {
		order = append(order, it.Name)
		matches = append(matches, it.Match)
	}
	// The name match first, then the two tagged pages (either order), then the page whose text has the word.
	if len(order) != 4 || order[0] != "Recipes" || order[3] != "Cookbook.dpage" {
		t.Fatalf("results = %v (%v)", order, matches)
	}
	for _, it := range res.Items[1:3] {
		if it.Match != "tag" || (it.Name != "Pancakes.dpage" && it.Name != "Dal.dpage") {
			t.Errorf("tag hit = %+v", it)
		}
		want := map[string]string{"Pancakes.dpage": "Tagged <mark>recipe</mark>", "Dal.dpage": "Tagged <mark>Recipe</mark>"}[it.Name]
		if it.Snippet != want {
			t.Errorf("snippet of %s = %q, want %q", it.Name, it.Snippet, want)
		}
	}
	if res.Items[3].Match != "content" {
		t.Errorf("the text match = %+v", res.Items[3])
	}

	// A plural, a typed prefix and another case find the same tags.
	for _, q := range []string{"recipes", "recip", "RECIPE"} {
		if got := w.names(q, "include", "names"); !containsAll(got, "Pancakes.dpage", "Dal.dpage") {
			t.Errorf("%q = %v", q, got)
		}
	}
	// A tag is not a substring match: "ecipe" finds the folder's name only.
	if got := w.names("ecipe", "include", "names"); !eq(got, []string{"Recipes"}) {
		t.Errorf("ecipe = %v", got)
	}
	// Too short to be a tag lookup.
	if got := w.names("re", "include", "names"); containsAll(got, "Pancakes.dpage") {
		t.Errorf("re = %v", got)
	}
	// The scope holds for tags too.
	other := w.item("", "Work", types.TypeFolder)
	if got := w.names("recipe", "scope", other.Id); len(got) != 0 {
		t.Errorf("scope Work = %v", got)
	}
	if got := w.names("dinner", "scope", recipes.Id); !eq(got, []string{"Dal.dpage"}) {
		t.Errorf("scope Recipes = %v", got)
	}
}

func containsAll(got []string, want ...string) bool {
	for _, w := range want {
		found := false
		for _, g := range got {
			found = found || g == w
		}
		if !found {
			return false
		}
	}
	return true
}
