// @file photo_folders_test.go
// @description Tests the Photos folders over HTTP: the default folder found by name in any case, a photo inside, outside, moved in, moved out, in a subfolder and trashed, a chosen folder, a deleted chosen folder, the owner-only setting, and that the month counters, the timeline, the summary and the Videos filter agree after every step.
package items_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/photoscope"
	"drift/internal/testutil"
)

type photoWorld struct {
	*api
}

func newPhotoWorld(t *testing.T) *photoWorld {
	testutil.UseRealPhotoScope(t)
	a := newAPI(t)
	// The helper added the whole-tree scope when the workspace was made, before the real resolution was switched on.
	if _, err := photoscope.Sync(a.s.App, a.ws.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := a.s.App.DB().NewQuery("DELETE FROM media_months").Execute(); err != nil {
		t.Fatal(err)
	}
	return &photoWorld{a}
}

func (p *photoWorld) photo(parent, name, mime string) string {
	p.t.Helper()
	id := p.create(parent, name, "file")
	if _, err := p.s.App.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = '2026-09-10 10:00:00.000Z' WHERE id = {:id}").Bind(dbx.Params{"m": mime, "id": id}).Execute(); err != nil {
		p.t.Fatal(err)
	}
	return id
}

// shown is what the timeline lists, what the summary says and what the month counters hold: they must be one number.
func (p *photoWorld) shown(step string) int {
	p.t.Helper()
	code, page := p.call("GET", "/api/media?workspace="+p.ws.Id+"&limit=200", p.member, "")
	if code != http.StatusOK {
		p.t.Fatalf("%s: timeline %d", step, code)
	}
	listed := len(page["items"].([]any))
	code, sum := p.call("GET", "/api/media/summary?workspace="+p.ws.Id, p.member, "")
	if code != http.StatusOK {
		p.t.Fatalf("%s: summary %d", step, code)
	}
	total := int(sum["total"].(float64))
	var counted int
	if err := p.s.App.DB().NewQuery("SELECT COALESCE(SUM(n), 0) FROM media_months WHERE workspace = {:ws} AND cls IN ('photo', 'video')").Bind(dbx.Params{"ws": p.ws.Id}).Row(&counted); err != nil {
		p.t.Fatal(err)
	}
	if listed != total || total != counted {
		p.t.Errorf("%s: timeline lists %d, summary says %d, counters hold %d", step, listed, total, counted)
	}
	return listed
}

func (p *photoWorld) setFolders(ids ...string) int {
	body := fmt.Sprintf(`{"folders":[%s]}`, strings.Join(quoted(ids), ","))
	code, _ := p.call("PUT", "/api/photos/folders?workspace="+p.ws.Id, p.member, body)
	return code
}

func quoted(ids []string) []string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = `"` + id + `"`
	}
	return out
}

func TestPhotosShowOnlyTheDefaultPhotosFolderAndFollowEveryMove(t *testing.T) {
	p := newPhotoWorld(t)
	outside := p.photo("", "outside.jpg", "image/jpeg")
	if n := p.shown("no Photos folder"); n != 0 {
		t.Fatalf("a workspace without a Photos folder shows %d photos", n)
	}
	code, body := p.call("GET", "/api/photos/folders?workspace="+p.ws.Id, p.member, "")
	if code != 200 || len(body["folders"].([]any)) != 0 || body["isDefault"] != true {
		t.Fatalf("folders without a Photos folder: %d %v", code, body)
	}

	photos := p.create("", "pHoToS", "folder") // any case
	inside := p.photo(photos, "inside.jpg", "image/jpeg")
	p.photo(photos, "clip.mp4", "video/mp4")
	if n := p.shown("Photos folder made"); n != 2 {
		t.Fatalf("shows %d, want the 2 inside", n)
	}
	sub := p.create(photos, "Trip", "folder")
	p.photo(sub, "deep.jpg", "image/jpeg")
	if n := p.shown("subfolder"); n != 3 {
		t.Fatalf("a subfolder counts with its parent: %d", n)
	}
	code, vids := p.call("GET", "/api/media?workspace="+p.ws.Id+"&kind=video", p.member, "")
	if code != 200 || len(vids["items"].([]any)) != 1 {
		t.Errorf("Videos filter: %d %v", code, vids)
	}

	move := func(id, target string) {
		t.Helper()
		if code, resp := p.call("POST", "/api/items/move", p.member, `{"ids":["`+id+`"],"target":"`+target+`"}`); code != 200 {
			t.Fatalf("move: %d %v", code, resp)
		}
	}
	move(outside, sub)
	if n := p.shown("moved in"); n != 4 {
		t.Errorf("moved in: %d", n)
	}
	move(inside, "root")
	if n := p.shown("moved out"); n != 3 {
		t.Errorf("moved out: %d", n)
	}
	move(sub, "root") // a whole subfolder leaves
	if n := p.shown("subfolder moved out"); n != 1 {
		t.Errorf("subfolder moved out: %d", n)
	}
	move(sub, photos)
	if n := p.shown("subfolder moved back"); n != 3 {
		t.Errorf("subfolder moved back: %d", n)
	}
	if code, _ := p.call("DELETE", "/api/items/"+sub, p.member, ""); code != 200 && code != 204 {
		t.Fatalf("trash: %d", code)
	}
	if n := p.shown("subfolder trashed"); n != 1 {
		t.Errorf("trashed: %d", n)
	}
	if code, _ := p.call("POST", "/api/items/"+sub+"/restore", p.member, ""); code != 200 && code != 204 {
		t.Fatalf("restore: %d", code)
	}
	if n := p.shown("restored"); n != 3 {
		t.Errorf("restored: %d", n)
	}

	// Renaming the default folder takes the scope away; naming it back returns it.
	p.patchItem(photos, map[string]any{"name": "Pictures"})
	if n := p.shown("renamed away"); n != 0 {
		t.Errorf("renamed away: %d", n)
	}
	p.patchItem(photos, map[string]any{"name": "Photos"})
	if n := p.shown("renamed back"); n != 3 {
		t.Errorf("renamed back: %d", n)
	}
}

func TestPhotosFoldersSettingChoosesFoldersAndIgnoresDeletedOnes(t *testing.T) {
	p := newPhotoWorld(t)
	photos := p.create("", "Photos", "folder")
	family := p.create("", "Family", "folder")
	p.photo(photos, "a.jpg", "image/jpeg")
	p.photo(family, "b.jpg", "image/jpeg")
	p.photo(family, "c.jpg", "image/jpeg")
	p.photo("", "d.jpg", "image/jpeg")
	if n := p.shown("default"); n != 1 {
		t.Fatalf("default: %d", n)
	}

	if code := p.setFolders(photos, family); code != 200 {
		t.Fatalf("save: %d", code)
	}
	if n := p.shown("both"); n != 3 {
		t.Errorf("both folders: %d", n)
	}
	code, body := p.call("GET", "/api/photos/folders?workspace="+p.ws.Id, p.member, "")
	folders := body["folders"].([]any)
	if code != 200 || len(folders) != 2 || body["isDefault"] != false || body["canManage"] != true || folders[0].(map[string]any)["path"] != "Drive" {
		t.Errorf("GET after save: %d %v", code, body)
	}

	if code := p.setFolders(family); code != 200 {
		t.Fatal(code)
	}
	if n := p.shown("only Family"); n != 2 {
		t.Errorf("only Family: %d", n)
	}
	// A chosen folder in the trash is ignored; nothing live is left, so the default comes back.
	if code, _ := p.call("DELETE", "/api/items/"+family, p.member, ""); code != 200 && code != 204 {
		t.Fatal(code)
	}
	if n := p.shown("chosen folder trashed"); n != 1 {
		t.Errorf("chosen folder trashed: %d", n)
	}
	if code := p.setFolders(); code != 200 {
		t.Fatal(code)
	}
	if n := p.shown("reset"); n != 1 {
		t.Errorf("reset: %d", n)
	}
}

func TestPhotosFoldersSettingRules(t *testing.T) {
	p := newPhotoWorld(t)
	folder := p.create("", "Photos", "folder")
	file := p.create("", "x.txt", "file")
	if code := p.setFolders(file); code != http.StatusNotFound {
		t.Errorf("a file is not a folder: %d", code)
	}
	if code := p.setFolders("nope"); code != http.StatusNotFound {
		t.Errorf("unknown folder: %d", code)
	}
	// A member who is not the owner reads but does not change.
	other := testutil.CreateUser(t, p.s.App, "reader@example.com")
	testutil.AddMember(t, p.s.App, p.ws, other, "member")
	token := testutil.Token(t, other)
	if code, body := p.call("GET", "/api/photos/folders?workspace="+p.ws.Id, token, ""); code != 200 || body["canManage"] != false {
		t.Errorf("member GET: %d %v", code, body)
	}
	if code, _ := p.call("PUT", "/api/photos/folders?workspace="+p.ws.Id, token, `{"folders":["`+folder+`"]}`); code != http.StatusForbidden {
		t.Errorf("member PUT: %d", code)
	}
	if code, _ := p.call("GET", "/api/photos/folders?workspace="+p.ws.Id, p.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider GET: %d", code)
	}
	if code, _ := p.call("PUT", "/api/photos/folders?workspace="+p.ws.Id, p.outsider, `{"folders":[]}`); code != http.StatusForbidden {
		t.Errorf("outsider PUT: %d", code)
	}
}
