// @file 002_items_rules.go
// @description Access rules for the item model collections, applied at the end of migration 002.
// Used by: 002_items_schema.go.
//
// Rules compare against the caller's own membership rows (`@request.auth.workspace_members_via_user`), a few rows
// per user, instead of joining from every item row. Writes by clients to the server-only collections are denied by
// leaving their rules nil (superusers only); the server itself writes through the app, which ignores rules.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"
)

// memberOf holds when the caller belongs to the workspace at the given field path of the record
// ("workspace", or "item.workspace" for collections that reach their workspace through an item).
func memberOf(workspacePath string) string {
	return `@request.auth.id != '' && @request.auth.workspace_members_via_user.workspace ?= ` + workspacePath
}

var memberOfRecordWorkspace = memberOf("workspace")

func applyItemRules(app core.App) error {
	set := func(name string, apply func(c *core.Collection)) error {
		c, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			return err
		}
		apply(c)
		return app.Save(c)
	}
	rule := func(s string) *string { return types.Pointer(s) }

	// Members work with items and tasks through the generic record API. A record can never be moved to another workspace by an update.
	for _, name := range []string{"items", "tasks"} {
		if err := set(name, func(c *core.Collection) {
			c.ListRule = rule(memberOfRecordWorkspace)
			c.ViewRule = c.ListRule
			c.CreateRule = c.ListRule
			c.UpdateRule = rule(memberOfRecordWorkspace + ` && @request.body.workspace:isset = false`)
			c.DeleteRule = c.ListRule
		}); err != nil {
			return err
		}
	}

	// Readable by members; written only by the server.
	for name, path := range map[string]string{"blobs": "workspace", "activity": "workspace", "file_versions": "item.workspace"} {
		if err := set(name, func(c *core.Collection) {
			c.ListRule = rule(memberOf(path))
			c.ViewRule = c.ListRule
		}); err != nil {
			return err
		}
	}

	// item_assets and jobs stay server-only for reads as well: item_assets drives access checks, and jobs carry internals.

	// A user's own per-item state, limited to items in workspaces they belong to.
	return set("user_item_state", func(c *core.Collection) {
		own := `@request.auth.id != '' && user = @request.auth.id`
		c.ListRule = rule(own)
		c.ViewRule = c.ListRule
		c.CreateRule = rule(own + ` && ` + memberOf("item.workspace"))
		c.UpdateRule = rule(own + ` && @request.body.user:isset = false && @request.body.item:isset = false`)
		c.DeleteRule = c.ListRule
	})
}
