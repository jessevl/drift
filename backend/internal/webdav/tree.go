// @file tree.go
// @description Maps WebDAV paths to items with direct SQL: node loading, name lookup, folder listing, and the path-to-id LRU cache.
// Used by: fs.go, files.go.
//
// Page folders are presented as one file `Budget.dpages`: a folder with an `index` is never a
// directory here, and its subpages are not part of the tree. Resolution never touches the PocketBase record API; one
// indexed query finds a child by name, and listing a folder is one range scan.
package webdav

import (
	"container/list"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/namekey"
	"drift/internal/types"
)

// dbTimeLayout is how PocketBase stores timestamps.
const dbTimeLayout = "2006-01-02 15:04:05.000Z"

// node is an item as the WebDAV tree shows it.
type node struct {
	ID         string
	Type       string
	Name       string // the name in the tree; a page folder `Budget` is `Budget.dpages`
	Parent     string // the parent folder's item id, "" for the workspace root
	StoredSize int64  // items.size: bytes of a file, the stored document of a native item
	Mime       string
	Updated    time.Time
	UpdatedRaw string
	SHA        string // the hash of a file's current version
	PageFolder bool
	Hidden     bool
	HasDav     bool // dead properties are stored (items.meta.dav)
	Dir        bool
	Root       bool
}

func (n *node) native() bool { return types.IsNative(n.Type) || n.PageFolder }

// rawNode is the row behind a node.
type rawNode struct {
	ID      string `db:"id"`
	Type    string `db:"type"`
	Name    string `db:"name"`
	Parent  string `db:"parent"`
	Size    int64  `db:"size"`
	Mime    string `db:"mime"`
	Updated string `db:"updated"`
	Index   string `db:"idx"`
	Hidden  bool   `db:"hidden"`
	SHA     string `db:"sha"`
	HasDav  bool   `db:"hasdav"`
}

const nodeSelect = "SELECT i.id, i.type, i.name, i.parent, i.size, COALESCE(i.mime, '') AS mime, i.updated, i.`index` AS idx, i.hidden, COALESCE(b.sha256, '') AS sha, (COALESCE(i.meta, '') LIKE '%\"dav\":%') AS hasdav " +
	"FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob "

func (r *rawNode) node() *node {
	n := &node{ID: r.ID, Type: r.Type, Name: r.Name, Parent: r.Parent, StoredSize: r.Size, Mime: r.Mime, UpdatedRaw: r.Updated, SHA: r.SHA, Hidden: r.Hidden, HasDav: r.HasDav}
	n.Updated, _ = time.Parse(dbTimeLayout, r.Updated)
	switch {
	case r.Type == types.TypeFolder && r.Index != "":
		n.PageFolder = true
		n.Name = r.Name + pageFolderExt
	case r.Type == types.TypeFolder:
		n.Dir = true
	}
	return n
}

// rootNode is the workspace root.
func rootNode() *node { return &node{Type: types.TypeFolder, Name: "/", Dir: true, Root: true} }

// fold is the comparison key of a name or path: the Unicode folding the unique name index uses (internal/namekey).
func fold(s string) string { return namekey.Key(s) }

// cleanPath normalises a request path to "/a/b" (no trailing slash; "/" for the root).
func cleanPath(p string) string {
	c := path.Clean("/" + p)
	if c == "." {
		return "/"
	}
	return c
}

// tree resolves paths of one workspace.
type tree struct {
	app   core.App
	ws    string
	cache *pathCache
}

// errNotDir is returned when a path goes through a file.
var errNotDir = os.ErrNotExist // os.IsNotExist, which the library uses, does not see through wrapped errors

// lookup finds the node at the cleaned path, or os.ErrNotExist.
func (t *tree) lookup(ctx context.Context, p string) (*node, error) {
	if p == "/" {
		return rootNode(), nil
	}
	key := fold(p)
	st := stateOf(ctx)
	if n := st.listed(key); n != nil {
		return n, nil
	}

	epoch := items.Epoch()
	if e, ok := t.cache.get(t.ws, key); ok {
		n, err := t.byID(e.id)
		if err == nil && n.Parent == e.parent && fold(n.Name) == fold(path.Base(p)) {
			return n, nil
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
	}

	segments := strings.Split(strings.TrimPrefix(p, "/"), "/")
	cur := rootNode()
	prefix := ""
	for _, seg := range segments {
		if !cur.Dir {
			return nil, errNotDir
		}
		n, err := t.child(cur.ID, seg)
		if err != nil {
			return nil, err
		}
		prefix += "/" + fold(seg)
		t.cache.put(epoch, t.ws, prefix, n.ID, n.Parent)
		cur = n
	}
	return cur, nil
}

// byID loads a live node of the workspace.
func (t *tree) byID(id string) (*node, error) {
	var r rawNode
	err := t.app.DB().NewQuery(nodeSelect + "WHERE i.id = {:id} AND i.workspace = {:ws} AND i.deleted = ''").
		Bind(dbx.Params{"id": id, "ws": t.ws}).One(&r)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, os.ErrNotExist
	}
	if err != nil {
		return nil, fmt.Errorf("load item %s: %w", id, err)
	}
	return r.node(), nil
}

// pageFolderExt is the extension a page folder carries in the tree (".dpages", from the type registry).
var pageFolderExt = types.PageFolderExtension()

// child finds the item that is called name inside the folder (ASCII case-insensitively).
func (t *tree) child(parent, name string) (*node, error) {
	one := func(extra string, params dbx.Params) (*node, error) {
		var r rawNode
		params["ws"], params["parent"] = t.ws, parent
		err := t.app.DB().NewQuery(nodeSelect +
			"WHERE i.workspace = {:ws} AND i.parent = {:parent} AND i.deleted = '' AND " + extra + " LIMIT 1").Bind(params).One(&r)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, fmt.Errorf("find %q in %s: %w", name, parent, err)
		}
		return r.node(), nil
	}

	// A page folder is addressed as `Budget.dpages`, so its own name `Budget` finds nothing, and a plain item wins
	// over a page folder (the name rules keep the two apart anyway).
	n, err := one("i.nameKey = {:name}", dbx.Params{"name": fold(name)})
	if err != nil {
		return nil, err
	}
	if n != nil && !n.PageFolder {
		return n, nil
	}
	if len(name) > len(pageFolderExt) && strings.EqualFold(name[len(name)-len(pageFolderExt):], pageFolderExt) {
		n, err = one("i.type = 'folder' AND i.`index` != '' AND i.nameKey = {:name}", dbx.Params{"name": fold(name[:len(name)-len(pageFolderExt)])})
		if err != nil || n != nil {
			return n, err
		}
	}
	return nil, os.ErrNotExist
}

// children lists a folder: every live item, hidden client junk included, page folders as files.
func (t *tree) children(parent string) ([]*node, error) {
	rows, err := t.app.DB().NewQuery(nodeSelect + "WHERE i.workspace = {:ws} AND i.parent = {:parent} AND i.deleted = ''").
		Bind(dbx.Params{"ws": t.ws, "parent": parent}).Rows()
	if err != nil {
		return nil, fmt.Errorf("list %s: %w", parent, err)
	}
	defer rows.Close()
	var out []*node
	for rows.Next() {
		var r rawNode
		if err := rows.ScanStruct(&r); err != nil {
			return nil, err
		}
		out = append(out, r.node())
	}
	return out, rows.Err()
}

// pathCache is an LRU of "workspace + folded path" to item id. Entries are checked against the row when used, and
// the whole cache is dropped when the item domain reports a rename, move, trash or promotion (items.Epoch).
type pathCache struct {
	mu    sync.Mutex
	max   int
	ll    *list.List
	m     map[string]*list.Element
	epoch uint64
}

type cacheEntry struct {
	key    string
	id     string
	parent string
}

func newPathCache(max int) *pathCache {
	return &pathCache{max: max, ll: list.New(), m: map[string]*list.Element{}, epoch: items.Epoch()}
}

// sync drops everything when the structure changed since the cache was last used. Callers hold c.mu.
func (c *pathCache) sync() {
	if now := items.Epoch(); now != c.epoch {
		c.ll.Init()
		c.m = map[string]*list.Element{}
		c.epoch = now
	}
}

func (c *pathCache) get(ws, key string) (cacheEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sync()
	el, ok := c.m[ws+"\x00"+key]
	if !ok {
		return cacheEntry{}, false
	}
	c.ll.MoveToFront(el)
	return el.Value.(cacheEntry), true
}

// put stores an entry that was resolved while the structure epoch was `epoch`; a lookup that raced with a move is dropped.
func (c *pathCache) put(epoch uint64, ws, key, id, parent string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sync()
	if epoch != c.epoch {
		return
	}
	k := ws + "\x00" + key
	if el, ok := c.m[k]; ok {
		el.Value = cacheEntry{key: k, id: id, parent: parent}
		c.ll.MoveToFront(el)
		return
	}
	c.m[k] = c.ll.PushFront(cacheEntry{key: k, id: id, parent: parent})
	for c.ll.Len() > c.max {
		last := c.ll.Back()
		c.ll.Remove(last)
		delete(c.m, last.Value.(cacheEntry).key)
	}
}
