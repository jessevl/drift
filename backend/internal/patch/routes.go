// @file routes.go
// @description Endpoints for partial document updates: page blocks, whiteboard elements, and fetching selected blocks.
// Ported from planneer@a73f6b2:backend/routes.go (handlePagePatch and the route registration)
//
// Every handler authenticates (401), checks the item's workspace membership (403) and the item's type (400).
// The document is changed inside one transaction with the save, so the derived fields, the item_assets rows and the
// size counters (all done by the items hooks) commit together with it.
// Used by: internal/server (RegisterRoutes).
package patch

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/types"
	"drift/internal/types/pkg"
	"drift/internal/workspaces"
)

// maxBlockIDs bounds one blocks request.
const maxBlockIDs = 500

// pendingTTL is how long a patch's block ids stay available to the realtime hook. Delivery to clients is
// asynchronous, so the patch has to outlive the save by a margin; messages sent later carry no block ids and
// clients fall back to fetching the item.
var pendingTTL = 2 * time.Second

// RegisterRoutes binds the patch endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.PATCH("/api/items/{id}/patch", patchPage).Bind(auth)
	r.GET("/api/items/{id}/blocks", getBlocks).Bind(auth)
	r.PATCH("/api/items/{id}/elements", patchElements).Bind(auth)
	r.PATCH("/api/items/{id}/basedoc", patchBaseDoc).Bind(auth)
}

// load finds the item and checks that the caller may change it and that it has the wanted type.
func load(e *core.RequestEvent, wantType string) (*core.Record, error) {
	rec, err := e.App.FindRecordById("items", e.Request.PathValue("id"))
	if err != nil {
		return nil, router.NewNotFoundError("Item not found", nil)
	}
	if _, err := workspaces.RequireMember(e, rec.GetString("workspace"), workspaces.RoleMember); err != nil {
		return nil, err
	}
	if rec.GetString("type") != wantType {
		return nil, router.NewBadRequestError(fmt.Sprintf("This endpoint is for %s items only", wantType), nil)
	}
	return rec, nil
}

// StaleBaseMessage is the 409 message of a patch whose base version is behind the item.
const StaleBaseMessage = "The item changed since the base version; fetch it, merge and send again"

// staleBaseError is update's refusal of a patch whose base version is behind the item.
type staleBaseError struct {
	Updated string
	Version int64
}

func (s *staleBaseError) Error() string { return StaleBaseMessage }

// failed turns update's error into the response: a stale base is a 409 that carries the current version (PocketBase's
// error type would turn the data into validation errors), everything else passes through.
func failed(e *core.RequestEvent, err error) error {
	var stale *staleBaseError
	if errors.As(err, &stale) {
		return e.JSON(http.StatusConflict, map[string]any{
			"status": http.StatusConflict, "message": StaleBaseMessage,
			"data": map[string]any{"updated": stale.Updated, "version": stale.Version},
		})
	}
	return err
}

// update runs change on the stored document and saves the result, in one transaction.
//
// base is the version the sender last saw (the item's `updated`, in Unix milliseconds; 0 skips the check). When the item
// has moved on since, another device's change landed between the sender's freshness check and this patch: the patch is
// refused with 409 and the current version (`data.updated`, `data.version`), so the sender merges the item's document
// into its own and sends again instead of finding out when the realtime event arrives.
func update(e *core.RequestEvent, id, itemType string, base int64, change func(doc json.RawMessage) (json.RawMessage, error)) (*core.Record, error) {
	var saved *core.Record
	err := e.App.RunInTransaction(func(tx core.App) error {
		rec, err := tx.FindRecordById("items", id)
		if err != nil {
			return router.NewNotFoundError("Item not found", nil)
		}
		if current := rec.GetDateTime("updated").Time().UnixMilli(); base > 0 && current > base {
			return &staleBaseError{Updated: rec.GetDateTime("updated").String(), Version: current}
		}
		doc, err := change(json.RawMessage(rec.GetString("doc")))
		if err != nil {
			var locked *LockError
			if errors.As(err, &locked) {
				return router.NewForbiddenError(locked.Message, nil)
			}
			return router.NewBadRequestError(err.Error(), nil)
		}
		if err := pkg.ValidateDoc(itemType, doc); err != nil {
			return router.NewBadRequestError(err.Error(), nil)
		}
		rec.Set("doc", string(doc))
		if e.Auth != nil {
			rec.Set("updatedBy", e.Auth.Id) // the page history and the activity feed attribute the edit to this person
		}
		if err := tx.Save(rec); err != nil {
			return err
		}
		saved = rec
		return nil
	})
	return saved, err
}

// respond returns the saved item without its heavy fields; clients already hold the content they sent.
func respond(e *core.RequestEvent, rec *core.Record) error {
	out := rec.PublicExport()
	delete(out, "doc")
	delete(out, "docText")
	delete(out, "previewStructured")
	return e.JSON(http.StatusOK, out)
}

func patchPage(e *core.RequestEvent) error {
	rec, err := load(e, types.TypePage)
	if err != nil {
		return err
	}
	var body PageBody
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}

	// The broadcast reads the pending patch while the save's messages are delivered.
	MergePendingPatch(rec.Id, body.Blocks, body.Deleted, body.BlockOrders)
	saved, err := update(e, rec.Id, types.TypePage, body.Base, func(doc json.RawMessage) (json.RawMessage, error) {
		return ApplyPage(doc, body)
	})
	if err != nil {
		DeletePendingPatch(rec.Id)
		return failed(e, err)
	}
	time.AfterFunc(pendingTTL, func() { DeletePendingPatch(rec.Id) })
	return respond(e, saved)
}

func getBlocks(e *core.RequestEvent) error {
	rec, err := load(e, types.TypePage)
	if err != nil {
		return err
	}
	var wanted []string
	for _, id := range strings.Split(e.Request.URL.Query().Get("ids"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			wanted = append(wanted, id)
		}
	}
	if len(wanted) == 0 {
		return router.NewBadRequestError("ids is required", nil)
	}
	if len(wanted) > maxBlockIDs {
		return router.NewBadRequestError(fmt.Sprintf("At most %d blocks per request", maxBlockIDs), nil)
	}

	var doc map[string]json.RawMessage
	if raw := rec.GetString("doc"); raw != "" {
		if err := json.Unmarshal([]byte(raw), &doc); err != nil {
			return fmt.Errorf("read page %s: %w", rec.Id, err)
		}
	}
	blocks := make(map[string]json.RawMessage, len(wanted))
	for _, id := range wanted {
		if block, ok := doc[id]; ok {
			blocks[id] = block
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"blocks": blocks})
}

func patchElements(e *core.RequestEvent) error {
	rec, err := load(e, types.TypeWhiteboard)
	if err != nil {
		return err
	}
	var body ElementsBody
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	saved, err := update(e, rec.Id, types.TypeWhiteboard, body.Base, func(doc json.RawMessage) (json.RawMessage, error) {
		return ApplyElements(doc, body)
	})
	if err != nil {
		return failed(e, err)
	}
	return respond(e, saved)
}

// patchBaseDoc merges the changed fields and views into a base's document (basedoc.go). A change the view locks forbid is a 403.
func patchBaseDoc(e *core.RequestEvent) error {
	rec, err := load(e, types.TypeBase)
	if err != nil {
		return err
	}
	m, err := workspaces.RequireMember(e, rec.GetString("workspace"), workspaces.RoleMember)
	if err != nil {
		return err
	}
	var body BaseDocBody
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	saved, err := update(e, rec.Id, types.TypeBase, body.Base, func(doc json.RawMessage) (json.RawMessage, error) {
		next, err := ApplyBaseDoc(doc, body)
		if err != nil {
			return nil, err
		}
		return EnforceViewLocks(doc, next, e.Auth.Id, m.Role.AtLeast(workspaces.RoleAdmin))
	})
	if err != nil {
		return failed(e, err)
	}
	return respond(e, saved)
}
