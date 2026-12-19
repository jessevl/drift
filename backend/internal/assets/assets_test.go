// @file assets_test.go
// @description Tests reference extraction from documents and the exact item_assets / refCount bookkeeping of Rebuild.
package assets_test

import (
	"crypto/sha256"
	"encoding/hex"
	"reflect"
	"sort"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/assets"
	"drift/internal/blobs"
	"drift/internal/testutil"
)

func sha(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func TestReferences(t *testing.T) {
	a, b := sha("a"), sha("b")
	tests := []struct {
		name, doc string
		want      []string
	}{
		{"a page image block", `{"b":{"type":"Image","value":[{"props":{"src":"asset:` + a + `"}}]}}`, []string{a}},
		{"whiteboard files", `{"elements":{},"files":{"f":{"asset":"asset:` + b + `"},"g":{"asset":"asset:` + a + `"}}}`, []string{a, b}},
		{"duplicates collapse", `{"x":["asset:` + a + `","asset:` + a + `"]}`, []string{a}},
		{"nested arrays and objects", `[[{"deep":{"er":["asset:` + b + `"]}}]]`, []string{b}},
		{"no references", `{"text":"hello"}`, nil},
		{"a mention in prose is not a reference", `{"text":"see asset:` + a + ` here"}`, nil},
		{"wrong length or case", `{"x":"asset:abc","y":"asset:` + a[:63] + `","z":"asset:` + upper(a) + `"}`, nil},
		{"other schemes", `{"x":"https://x/asset:` + a + `","y":"data:image/png;base64,AAA"}`, nil},
		{"invalid JSON keeps what was read before the error", `{"x":"asset:` + a + `", "y": [`, []string{a}},
		{"empty", ``, nil},
	}
	for _, tc := range tests {
		sort.Strings(tc.want)
		if got := assets.References(tc.doc); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}

func upper(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'a' && c <= 'f' {
			b[i] = c - 32
		}
	}
	return string(b)
}

type fixture struct {
	t    *testing.T
	app  core.App
	ws   *core.Record
	item *core.Record
}

func newFixture(t *testing.T) *fixture {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	return &fixture{t: t, app: app, ws: ws, item: testutil.CreateItem(t, app, ws, "", "Doc.dpage", "page")}
}

func (f *fixture) rebuild(doc string) {
	f.t.Helper()
	if err := f.app.RunInTransaction(func(tx core.App) error {
		return assets.Rebuild(tx, f.item.Id, f.ws.Id, doc, time.Now())
	}); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) refCount(hash string) int64 {
	f.t.Helper()
	var n int64
	if err := f.app.DB().NewQuery("SELECT refCount FROM blobs WHERE workspace = {:ws} AND sha256 = {:s}").Bind(dbx.Params{"ws": f.ws.Id, "s": hash}).Row(&n); err != nil {
		f.t.Fatalf("blob %s: %v", hash[:6], err)
	}
	return n
}

func (f *fixture) linked() []string {
	f.t.Helper()
	var out []string
	err := f.app.DB().NewQuery(`SELECT b.sha256 FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:i} ORDER BY b.sha256`).Bind(dbx.Params{"i": f.item.Id}).Column(&out)
	if err != nil {
		f.t.Fatal(err)
	}
	return out
}

func TestRebuildAddsAndRemovesExactly(t *testing.T) {
	f := newFixture(t)
	a, b, c := sha("a"), sha("b"), sha("c")
	doc := func(hashes ...string) string {
		s := `{"blocks":[`
		for i, h := range hashes {
			if i > 0 {
				s += ","
			}
			s += `"asset:` + h + `"`
		}
		return s + `]}`
	}

	f.rebuild(doc(a, b))
	if !reflect.DeepEqual(f.linked(), sorted(a, b)) || f.refCount(a) != 1 || f.refCount(b) != 1 {
		t.Fatalf("after adding a,b: %v a=%d b=%d", f.linked(), f.refCount(a), f.refCount(b))
	}

	f.rebuild(doc(a, b)) // saving again changes nothing
	if f.refCount(a) != 1 || f.refCount(b) != 1 {
		t.Fatalf("a repeated save changed counts: a=%d b=%d", f.refCount(a), f.refCount(b))
	}

	f.rebuild(doc(b, c, c)) // a removed, c added, duplicate c counted once
	if !reflect.DeepEqual(f.linked(), sorted(b, c)) || f.refCount(a) != 0 || f.refCount(b) != 1 || f.refCount(c) != 1 {
		t.Fatalf("after b,c: %v a=%d b=%d c=%d", f.linked(), f.refCount(a), f.refCount(b), f.refCount(c))
	}

	f.rebuild(`{"blocks":[]}`) // all removed
	if len(f.linked()) != 0 || f.refCount(b) != 0 || f.refCount(c) != 0 {
		t.Fatalf("after clearing: %v b=%d c=%d", f.linked(), f.refCount(b), f.refCount(c))
	}
}

func TestRebuildCountsEveryItemOnce(t *testing.T) {
	f := newFixture(t)
	other := testutil.CreateItem(t, f.app, f.ws, "", "Other.dpage", "page")
	h := sha("shared")
	doc := `{"x":"asset:` + h + `"}`

	f.rebuild(doc)
	if err := f.app.RunInTransaction(func(tx core.App) error { return assets.Rebuild(tx, other.Id, f.ws.Id, doc, time.Now()) }); err != nil {
		t.Fatal(err)
	}
	if f.refCount(h) != 2 {
		t.Fatalf("two items reference the blob: refCount = %d", f.refCount(h))
	}
	f.rebuild(`{}`)
	if f.refCount(h) != 1 {
		t.Fatalf("one item left: refCount = %d", f.refCount(h))
	}
}

func TestRebuildCreatesPlaceholdersForBlobsThatHaveNotArrived(t *testing.T) {
	f := newFixture(t)
	h := sha("offline image")
	f.rebuild(`{"src":"asset:` + h + `"}`)

	var size int64
	if err := f.app.DB().NewQuery("SELECT size FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": h}).Row(&size); err != nil || size != 0 {
		t.Fatalf("placeholder: size %d err %v", size, err)
	}
	// The upload later completes the same row, which is already referenced.
	store := blobs.NewStore(f.app)
	if _, err := store.Ingest(t.Context(), f.ws.Id, stringReader("offline image"), "image/png"); err != nil {
		t.Fatal(err)
	}
	if f.refCount(h) != 1 {
		t.Fatalf("refCount after the upload = %d", f.refCount(h))
	}
}

func TestRebuildKeepsWorkspacesApart(t *testing.T) {
	f := newFixture(t)
	user := testutil.CreateUser(t, f.app, "b@example.com")
	other := testutil.CreateWorkspace(t, f.app, user, "Other")
	otherItem := testutil.CreateItem(t, f.app, other, "", "O.dpage", "page")
	h := sha("same hash")

	f.rebuild(`{"x":"asset:` + h + `"}`)
	if err := f.app.RunInTransaction(func(tx core.App) error {
		return assets.Rebuild(tx, otherItem.Id, other.Id, `{"x":"asset:`+h+`"}`, time.Now())
	}); err != nil {
		t.Fatal(err)
	}
	var rows int
	_ = f.app.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": h}).Row(&rows)
	if rows != 2 {
		t.Fatalf("each workspace has its own blob row, got %d", rows)
	}
}

func sorted(v ...string) []string {
	sort.Strings(v)
	return v
}
