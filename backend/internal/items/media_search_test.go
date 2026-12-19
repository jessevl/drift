// @file media_search_test.go
// @description Photos' own search: `q` keeps the photos whose words (name, place, camera, month in docText) start with every typed word, in the timeline and in its summary, plus with `pic=1` the photos a recent search by picture found, or with `pic=only` those alone.
package items_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/items"
)

func TestMediaQueryMatchesPhotoWords(t *testing.T) {
	a := newAPI(t)
	lisbon := a.geo("a.jpg", "2026-05-01 10:00:00.000Z", 38.72, -9.14, "Lisbon, Portugal")
	other := a.geo("b.jpg", "2026-05-02 10:00:00.000Z", 52.1, 5.1, "")
	for id, words := range map[string]string{lisbon: "Lisbon Portugal Sony A7 May 2026", other: "Utrecht Netherlands May 2026"} {
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET docText = {:w} WHERE id = {:id}").Bind(dbx.Params{"w": words, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	base := "/api/media?workspace=" + a.ws.Id
	same(t, a.idsOf(a.get(base+"&q=portug")), []string{lisbon})
	same(t, a.idsOf(a.get(base+"&q=sony%20may")), []string{lisbon})
	same(t, a.idsOf(a.get(base+"&q=may%202026")), []string{other, lisbon})
	same(t, a.idsOf(a.get(base+"&q=%22%28")), []string{})

	sum := a.get("/api/media/summary?workspace=" + a.ws.Id + "&q=portugal")
	if sum["total"].(float64) != 1 {
		t.Errorf("summary total = %v", sum["total"])
	}
}

// Search by picture: with `pic=1` the photos a recent picture search of the same words found are added to the word
// matches; without it, or without Compass, only the words count.
func TestMediaQueryAddsRememberedPictureMatches(t *testing.T) {
	a := newAPI(t)
	beach := a.geo("IMG_1.jpg", "2026-05-01 10:00:00.000Z", 38.72, -9.14, "")
	named := a.geo("beach day.jpg", "2026-05-02 10:00:00.000Z", 52.1, 5.1, "")
	a.geo("cake.jpg", "2026-05-03 10:00:00.000Z", 52.1, 5.1, "")
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET docText = 'beach day' WHERE id = {:id}").Bind(dbx.Params{"id": named}).Execute(); err != nil {
		t.Fatal(err)
	}
	items.PictureMatches = func(workspace, q string) []string {
		if workspace == a.ws.Id && q == "beach" {
			return []string{beach}
		}
		return nil
	}
	t.Cleanup(func() { items.PictureMatches = nil })
	base := "/api/media?workspace=" + a.ws.Id + "&q=beach"
	same(t, a.idsOf(a.get(base)), []string{named})
	same(t, a.idsOf(a.get(base+"&pic=1")), []string{named, beach})
	// `pic=only` keeps the picture matches alone (the palette lists them apart), still under the other filters.
	same(t, a.idsOf(a.get(base+"&pic=only")), []string{beach})
	same(t, a.idsOf(a.get(base+"&pic=only&places=1")), []string{beach})
	same(t, a.idsOf(a.get(base+"&pic=only&kind=video")), []string{})
	same(t, a.idsOf(a.get("/api/media?workspace="+a.ws.Id+"&q=cake&pic=only")), []string{})
	if sum := a.get("/api/media/summary?workspace=" + a.ws.Id + "&q=beach&pic=1"); sum["total"].(float64) != 2 {
		t.Errorf("summary total = %v", sum["total"])
	}
}
