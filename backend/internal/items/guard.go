// @file guard.go
// @description Request hook that rejects client writes to server-managed item fields.
// Used by: internal/server (registered in Setup).
//
// Members may create and update items through PocketBase's generic record API. These fields are derived or enforced by the server and must never come from a client.
// Server code saves records directly (not as requests), so it is unaffected. Superusers (admin UI) are exempt.
package items

import (
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// ServerOnlyFields are the items fields a client request may not set.
var ServerOnlyFields = []string{
	"path", "size", "nativeCount", "lazyCount", "childCount", "currentVersion", "deleted", "deletedRoot",
	"system", "thumbs", "thumbHash", "meta", "docText", "excerpt", "previewStructured", "index",
}

var serverOnly = func() map[string]bool {
	m := make(map[string]bool, len(ServerOnlyFields))
	for _, f := range ServerOnlyFields {
		m[f] = true
	}
	return m
}()

// RegisterGuard binds the guard to create and update requests on the items collection.
func RegisterGuard(app core.App) {
	app.OnRecordCreateRequest("items").BindFunc(func(e *core.RecordRequestEvent) error {
		if err := rejectServerOnlyFields(e); err != nil {
			return err
		}
		return e.Next()
	})
	app.OnRecordUpdateRequest("items").BindFunc(func(e *core.RecordRequestEvent) error {
		if err := rejectServerOnlyFields(e); err != nil {
			return err
		}
		return e.Next()
	})
}

func rejectServerOnlyFields(e *core.RecordRequestEvent) error {
	if e.HasSuperuserAuth() {
		return nil
	}
	info, err := e.RequestInfo()
	if err != nil {
		return e.BadRequestError("Failed to read the submitted data.", err)
	}

	var rejected []string
	for key := range info.Body {
		if serverOnly[fieldName(key)] {
			rejected = append(rejected, key)
		}
	}
	if len(rejected) == 0 {
		return nil
	}
	sort.Strings(rejected)
	return e.BadRequestError("These fields are managed by the server and cannot be set: "+strings.Join(rejected, ", "), nil)
}

// fieldName strips PocketBase's body modifiers (`size+`, `size-`, `+tags`), which would otherwise bypass the check.
func fieldName(key string) string {
	return strings.TrimRight(strings.TrimLeft(key, "+"), "+-")
}
