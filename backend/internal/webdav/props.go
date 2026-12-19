// @file props.go
// @description Dead properties (PROPPATCH) kept in items.meta.dav, a guard against malformed namespace declarations in PROPFIND bodies, and the lock check COPY needs.
// Used by: files.go (propStore is embedded in the open file types), server.go.
//
// Dead properties are the arbitrary name/value pairs clients attach to resources (Finder and Windows set a few). They live in
// the item row's `meta` JSON under "dav", so they survive restarts and travel with COPY, and they never change `updated`
// (the ETag): a property is not content. The library asks every listed child for its dead properties, so nodes carry a
// flag telling whether any exist and the common case costs no query.
package webdav

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"golang.org/x/net/webdav"
)

// maxDavProps bounds the stored properties of one item (items.meta allows 100 KB in total).
const maxDavProps = 32 << 10

type storedProp struct {
	Lang string `json:"lang,omitempty"`
	XML  string `json:"xml"`
}

// propStore reads and writes the dead properties of one item. It implements webdav.DeadPropsHolder.
type propStore struct {
	fsys *fileSystem
	n    *node
}

var _ webdav.DeadPropsHolder = propStore{}

func propKey(n xml.Name) string { return n.Space + " " + n.Local }

func parsePropKey(k string) xml.Name {
	space, local, _ := strings.Cut(k, " ")
	return xml.Name{Space: space, Local: local}
}

// load returns the whole meta object and its "dav" part.
func (p propStore) load() (meta map[string]json.RawMessage, props map[string]storedProp, err error) {
	var raw string
	if err := p.fsys.s.app.DB().NewQuery("SELECT COALESCE(meta, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": p.n.ID}).Row(&raw); err != nil {
		return nil, nil, fmt.Errorf("read properties of %s: %w", p.n.ID, err)
	}
	meta = map[string]json.RawMessage{}
	if strings.TrimSpace(raw) != "" {
		if err := json.Unmarshal([]byte(raw), &meta); err != nil {
			return nil, nil, fmt.Errorf("decode meta of %s: %w", p.n.ID, err)
		}
	}
	props = map[string]storedProp{}
	if d, ok := meta["dav"]; ok {
		if err := json.Unmarshal(d, &props); err != nil {
			return nil, nil, fmt.Errorf("decode properties of %s: %w", p.n.ID, err)
		}
	}
	return meta, props, nil
}

func (p propStore) DeadProps() (map[xml.Name]webdav.Property, error) {
	quota, err := p.quotaProps()
	if err != nil {
		return nil, err
	}
	if p.n.Root || !p.n.HasDav {
		return quota, nil
	}
	_, props, err := p.load()
	if err != nil {
		return nil, err
	}
	out := make(map[xml.Name]webdav.Property, len(props)+len(quota))
	for k, v := range props {
		name := parsePropKey(k)
		out[name] = webdav.Property{XMLName: name, Lang: v.Lang, InnerXML: []byte(v.XML)}
	}
	for name, prop := range quota {
		out[name] = prop
	}
	return out, nil
}

func (p propStore) Patch(patches []webdav.Proppatch) ([]webdav.Propstat, error) {
	status := func(code int, which func(webdav.Property) bool) []webdav.Propstat {
		var ok, rest []webdav.Property
		for _, pp := range patches {
			for _, pr := range pp.Props {
				pr.InnerXML = nil
				if which(pr) {
					ok = append(ok, pr)
				} else {
					rest = append(rest, pr)
				}
			}
		}
		out := []webdav.Propstat{{Props: ok, Status: code}}
		if len(rest) > 0 {
			out = append(out, webdav.Propstat{Props: rest, Status: http.StatusFailedDependency})
		}
		return out
	}

	// DAV: properties are live (computed), so they are protected; the root has no row to hold anything.
	protected := func(pr webdav.Property) bool { return p.n.Root || pr.XMLName.Space == "DAV:" }
	for _, pp := range patches {
		for _, pr := range pp.Props {
			if protected(pr) {
				return status(http.StatusForbidden, protected), nil
			}
		}
	}

	meta, props, err := p.load()
	if err != nil {
		return nil, err
	}
	for _, pp := range patches {
		for _, pr := range pp.Props {
			if pp.Remove {
				delete(props, propKey(pr.XMLName))
			} else {
				props[propKey(pr.XMLName)] = storedProp{Lang: pr.Lang, XML: string(pr.InnerXML)}
			}
		}
	}
	tooBig := func(webdav.Property) bool { return true }
	encoded, err := json.Marshal(props)
	if err != nil {
		return nil, err
	}
	if len(encoded) > maxDavProps {
		return status(http.StatusInsufficientStorage, tooBig), nil
	}
	if len(props) == 0 {
		delete(meta, "dav")
	} else {
		meta["dav"] = encoded
	}
	out, err := json.Marshal(meta)
	if err != nil {
		return nil, err
	}
	// No `updated` here: a property is not content, and the ETag must not change.
	if _, err := p.fsys.s.app.DB().NewQuery("UPDATE items SET meta = {:meta} WHERE id = {:id}").
		Bind(dbx.Params{"meta": string(out), "id": p.n.ID}).Execute(); err != nil {
		return nil, fmt.Errorf("store properties of %s: %w", p.n.ID, err)
	}
	return status(http.StatusOK, func(webdav.Property) bool { return true }), nil
}

// checkNamespaces rejects XML that declares a prefix with an empty namespace (xmlns:a=""), which XML Namespaces 1.0
// forbids and which litmus's propfind_invalid2 sends. Go's decoder accepts it.
func checkNamespaces(body []byte) bool {
	dec := xml.NewDecoder(bytes.NewReader(body))
	for {
		tok, err := dec.RawToken()
		if err != nil {
			return true // malformed XML is the library's to report
		}
		if start, ok := tok.(xml.StartElement); ok {
			for _, a := range start.Attr {
				if a.Name.Space == "xmlns" && a.Value == "" {
					return false
				}
			}
		}
	}
}

// guardXMLBody reads a small PROPFIND or PROPPATCH body, refuses invalid namespace declarations (400), and hands the
// body back to the request. It returns the body it read and reports whether the request may go on.
func guardXMLBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	if r.Body == nil || r.ContentLength == 0 {
		return nil, true
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20+1))
	if err != nil || len(body) > 1<<20 {
		http.Error(w, "The request body is too large or unreadable", http.StatusBadRequest)
		return nil, false
	}
	if !checkNamespaces(body) {
		http.Error(w, "Invalid namespace declaration", http.StatusBadRequest)
		return nil, false
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	return body, true
}

// copyLockTokens extracts the lock tokens of an If header ("(<opaquelocktoken:...> [etag])").
var copyLockTokens = regexp.MustCompile(`<([^>]+)>`)

// confirmDestination checks that the destination of a COPY is not locked by someone else. The library does this for the
// methods it runs itself; COPY is ours. Without an If header a short-lived lock proves nobody holds one.
func confirmDestination(ls webdav.LockSystem, r *http.Request, dst string) (release func(), status int, err error) {
	now := time.Now()
	hdr := r.Header.Get("If")
	if hdr == "" {
		token, err := ls.Create(now, webdav.LockDetails{Root: dst, Duration: -1, ZeroDepth: true})
		if errors.Is(err, webdav.ErrLocked) {
			return nil, http.StatusLocked, err
		}
		if err != nil {
			return nil, http.StatusInternalServerError, err
		}
		return func() { ls.Unlock(now, token) }, 0, nil
	}
	var conds []webdav.Condition
	for _, m := range copyLockTokens.FindAllStringSubmatch(hdr, -1) {
		conds = append(conds, webdav.Condition{Token: m[1]})
	}
	release, err = ls.Confirm(now, "", dst, conds...)
	switch {
	case err == nil:
		return release, 0, nil
	case errors.Is(err, webdav.ErrLocked):
		return nil, http.StatusLocked, err
	}
	return nil, http.StatusPreconditionFailed, err
}
