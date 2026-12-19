// @file basedoc.go
// @description Key-level merge for the document of a base (schema and views) and the view-lock rule.
// Based on whiteboard.go (a patch carries only the keys its sender changed); there is no Planneer counterpart.
//
// A base document is `{version, primaryField, fields: {id: def}, fieldOrder, views: {id: def}, viewOrder, autoSeq, ...}`.
// A patch names the fields and views its sender changed, so two devices that edited different keys both survive. The same
// key resolves in arrival order at the server, which is the single authority (a client that loses a key sees it replaced
// when it merges the server's document). The rules:
//   - A field is replaced whole, except that a tombstoned field (`deleted: true`) never comes back: a stale device cannot
//     resurrect a column.
//   - A deleted view is listed in `deletedViews`, a tombstone list that is kept in the document, so a late edit of the same
//     view is ignored (delete wins over edit, in any arrival order).
//   - `fieldOrder` and `viewOrder` are sent whole, and only by a sender that changed them. The server keeps that order for
//     the ids it names and appends every other live id, so ids added concurrently by two devices both end up in the list.
//   - `autoSeq` only grows. Any other top-level key (`primaryField`, `description`, `layout`, ...) is replaced when sent.
//
// Used by: routes.go, internal/bases (the update hook for the generic item write).
package patch

import (
	"encoding/json"
	"fmt"
	"reflect"
	"regexp"
	"sort"
	"strings"
)

// BaseDocBody is the body of PATCH /api/items/{id}/basedoc.
type BaseDocBody struct {
	Fields       map[string]json.RawMessage `json:"fields"`
	Views        map[string]json.RawMessage `json:"views"`
	DeletedViews []string                   `json:"deletedViews"`
	FieldOrder   []string                   `json:"fieldOrder"`
	ViewOrder    []string                   `json:"viewOrder"`
	// Top holds changed top-level keys other than the keyed maps and the orders.
	Top map[string]json.RawMessage `json:"top"`
	// Base is the version (the item's `updated`, in Unix milliseconds) the sender last saw; 0 means none (see update).
	Base int64 `json:"base"`
}

var baseKeyPattern = regexp.MustCompile(`^[A-Za-z0-9_]{1,40}$`)

// reservedTop are the document keys a patch may not set through Top.
var reservedTop = map[string]bool{"fields": true, "views": true, "fieldOrder": true, "viewOrder": true, "deletedViews": true, "version": true}

func decodeMap(top map[string]json.RawMessage, key string) (map[string]json.RawMessage, error) {
	out := map[string]json.RawMessage{}
	raw, ok := top[key]
	if !ok || string(raw) == "null" {
		return out, nil
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("stored base %s are not an object: %w", key, err)
	}
	if out == nil {
		out = map[string]json.RawMessage{}
	}
	return out, nil
}

func decodeStrings(top map[string]json.RawMessage, key string) []string {
	var out []string
	if raw, ok := top[key]; ok {
		_ = json.Unmarshal(raw, &out)
	}
	return out
}

func isDeletedField(raw json.RawMessage) bool {
	var f struct {
		Deleted bool `json:"deleted"`
	}
	return json.Unmarshal(raw, &f) == nil && f.Deleted
}

// mergeOrder returns the order the sender asked for (ids that exist, once each), then every live id it did not name in
// its previous relative order.
func mergeOrder(incoming, stored []string, live func(id string) bool) []string {
	out := make([]string, 0, len(incoming)+len(stored))
	seen := map[string]bool{}
	for _, list := range [][]string{incoming, stored} {
		for _, id := range list {
			if !seen[id] && live(id) {
				seen[id] = true
				out = append(out, id)
			}
		}
	}
	return out
}

// ApplyBaseDoc merges the patch into the stored base document and returns the new document.
func ApplyBaseDoc(doc json.RawMessage, body BaseDocBody) (json.RawMessage, error) {
	var top map[string]json.RawMessage
	if trimmed := strings.TrimSpace(string(doc)); trimmed != "" && trimmed != "null" {
		if err := json.Unmarshal(doc, &top); err != nil {
			return nil, fmt.Errorf("stored base document is not an object: %w", err)
		}
	}
	if top == nil {
		top = map[string]json.RawMessage{}
	}
	fields, err := decodeMap(top, "fields")
	if err != nil {
		return nil, err
	}
	views, err := decodeMap(top, "views")
	if err != nil {
		return nil, err
	}
	tombstones := decodeStrings(top, "deletedViews")
	dead := map[string]bool{}
	for _, id := range tombstones {
		dead[id] = true
	}

	for id, raw := range body.Fields {
		if !baseKeyPattern.MatchString(id) {
			return nil, fmt.Errorf("invalid field id %q", id)
		}
		if stored, ok := fields[id]; ok && isDeletedField(stored) && !isDeletedField(raw) {
			continue // a tombstone is final
		}
		fields[id] = raw
	}
	for id, raw := range body.Views {
		if !baseKeyPattern.MatchString(id) {
			return nil, fmt.Errorf("invalid view id %q", id)
		}
		if dead[id] {
			continue
		}
		views[id] = raw
	}
	for _, id := range body.DeletedViews {
		if !baseKeyPattern.MatchString(id) {
			return nil, fmt.Errorf("invalid view id %q", id)
		}
		delete(views, id)
		dead[id] = true
	}

	if len(body.FieldOrder) > 0 || len(body.Fields) > 0 {
		top["fieldOrder"] = mustJSON(mergeOrder(body.FieldOrder, decodeStrings(top, "fieldOrder"), func(id string) bool {
			raw, ok := fields[id]
			return ok && !isDeletedField(raw)
		}))
	}
	if len(body.ViewOrder) > 0 || len(body.Views) > 0 || len(body.DeletedViews) > 0 {
		top["viewOrder"] = mustJSON(mergeOrder(body.ViewOrder, decodeStrings(top, "viewOrder"), func(id string) bool {
			_, ok := views[id]
			return ok
		}))
	}

	for key, raw := range body.Top {
		if reservedTop[key] {
			return nil, fmt.Errorf("%q cannot be set through top", key)
		}
		if key == "autoSeq" {
			var incoming, stored float64
			_ = json.Unmarshal(raw, &incoming)
			if cur, ok := top[key]; ok {
				_ = json.Unmarshal(cur, &stored)
			}
			if incoming <= stored {
				continue
			}
		}
		top[key] = raw
	}

	top["fields"] = mustJSON(fields)
	top["views"] = mustJSON(views)
	if len(dead) > 0 {
		ids := make([]string, 0, len(dead))
		for id := range dead {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		top["deletedViews"] = mustJSON(ids)
	}
	if _, ok := top["version"]; !ok {
		top["version"] = json.RawMessage(`1`)
	}
	return json.Marshal(top)
}

// LockError is returned for a change the view locks forbid; the HTTP layers answer it with 403.
type LockError struct{ Message string }

func (e *LockError) Error() string { return e.Message }

func decodeAny(raw json.RawMessage) map[string]any {
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	return out
}

func isLocked(view map[string]any) bool {
	locked, _ := view["locked"].(bool)
	return locked
}

func withoutLock(view map[string]any) map[string]any {
	out := make(map[string]any, len(view))
	for k, v := range view {
		if k != "locked" && k != "lockedBy" {
			out[k] = v
		}
	}
	return out
}

// EnforceViewLocks checks a change of a base document against the view locks it stored and returns the document to save.
//
// A locked view cannot be changed or deleted. It can be unlocked, with nothing else changed, by the person who locked it
// or by a workspace admin. A view that becomes locked gets `lockedBy` set to the caller; the client's value is ignored.
// `actor` is the caller's user id (empty for server-side writes, which are not checked).
func EnforceViewLocks(oldDoc, newDoc json.RawMessage, actor string, isAdmin bool) (json.RawMessage, error) {
	if actor == "" {
		return newDoc, nil
	}
	var oldTop, newTop map[string]json.RawMessage
	if json.Unmarshal(oldDoc, &oldTop) != nil || json.Unmarshal(newDoc, &newTop) != nil {
		return newDoc, nil // malformed documents are the validator's to refuse
	}
	oldViews, _ := decodeMap(oldTop, "views")
	newViews, _ := decodeMap(newTop, "views")
	changed := false

	for id, rawOld := range oldViews {
		before := decodeAny(rawOld)
		if !isLocked(before) {
			continue
		}
		rawNew, ok := newViews[id]
		if !ok {
			return nil, &LockError{fmt.Sprintf("The view %q is locked and cannot be deleted", viewName(before, id))}
		}
		after := decodeAny(rawNew)
		if reflect.DeepEqual(before, after) {
			continue
		}
		if isLocked(after) {
			return nil, &LockError{fmt.Sprintf("The view %q is locked; unlock it to change it", viewName(before, id))}
		}
		if !reflect.DeepEqual(withoutLock(before), withoutLock(after)) {
			return nil, &LockError{fmt.Sprintf("The view %q is locked; unlock it first, then change it", viewName(before, id))}
		}
		lockedBy, _ := before["lockedBy"].(string)
		if lockedBy != "" && lockedBy != actor && !isAdmin {
			return nil, &LockError{fmt.Sprintf("Only the person who locked the view %q or a workspace admin can unlock it", viewName(before, id))}
		}
	}

	for id, rawNew := range newViews {
		after := decodeAny(rawNew)
		if !isLocked(after) {
			continue
		}
		if before, ok := oldViews[id]; ok && isLocked(decodeAny(before)) {
			continue
		}
		after["lockedBy"] = actor
		encoded, err := json.Marshal(after)
		if err != nil {
			return nil, err
		}
		newViews[id] = encoded
		changed = true
	}
	if !changed {
		return newDoc, nil
	}
	newTop["views"] = mustJSON(newViews)
	return json.Marshal(newTop)
}

func viewName(view map[string]any, id string) string {
	if name, _ := view["name"].(string); name != "" {
		return name
	}
	return id
}
