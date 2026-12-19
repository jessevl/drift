// @file errors.go
// @description Domain errors of the item tree, as PocketBase API errors so handlers and hooks can return them unchanged.
// Used by: every file in this package.
package items

import (
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

func errNotFound(format string, args ...any) *router.ApiError {
	return router.NewNotFoundError(fmt.Sprintf(format, args...), nil)
}

func errInvalid(format string, args ...any) *router.ApiError {
	return router.NewBadRequestError(fmt.Sprintf(format, args...), nil)
}

func errForbidden(format string, args ...any) *router.ApiError {
	return router.NewForbiddenError(fmt.Sprintf(format, args...), nil)
}

// errConflict is a 409 that lists the names that clash, so clients can offer a rename.
func errConflict(names []string) *router.ApiError {
	return router.NewApiError(http.StatusConflict,
		"An item with the same name already exists here: "+strings.Join(names, ", "),
		map[string]any{"conflicts": names})
}

func errTooLarge(format string, args ...any) *router.ApiError {
	return router.NewApiError(http.StatusRequestEntityTooLarge, fmt.Sprintf(format, args...), nil)
}

// errConflictMsg is a 409 for state conflicts that are not about names.
func errConflictMsg(format string, args ...any) *router.ApiError {
	return router.NewApiError(http.StatusConflict, fmt.Sprintf(format, args...), nil)
}
