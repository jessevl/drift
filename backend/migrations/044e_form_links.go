// @file 044e_form_links.go
// @description Migration 044e: `shares.formView`, the form view of a base that a public form link opens (empty for an ordinary link to an item).
// Used by: the migration runner, internal/sharing (form links). Idempotent; there is no down migration.
//
// A form link is a row of `shares` like any other link (token hash, expiry, revocation, the Shared view), so it is
// revoked and listed the same way. The public item endpoints refuse a link with a form view, and the form endpoints
// refuse a link without one, so a form link never reads the base's rows. No index: links are found by token hash and item.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunFormLinks, nil)
}

// RunFormLinks applies migration 044e; it is idempotent (the test runs it twice).
func RunFormLinks(app core.App) error {
	c, err := app.FindCollectionByNameOrId("shares")
	if err != nil {
		return err
	}
	if c.Fields.GetByName("formView") != nil {
		return nil
	}
	c.Fields.Add(&core.TextField{Name: "formView", Max: 40})
	if err := app.Save(c); err != nil {
		return fmt.Errorf("add shares.formView: %w", err)
	}
	return nil
}
