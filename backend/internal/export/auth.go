// @file auth.go
// @description Authentication for downloads started by a browser form: the user's auth token in a form field.
// Used by: download.go (RegisterRoutes).
//
// A download that the browser itself performs (so its download UI shows progress and a multi-gigabyte file never sits
// in page memory) cannot carry an Authorization header. A form post can carry the token in its body instead: unlike a
// query string, a request body does not end up in access logs or the browser history.
package export

import (
	"mime"
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// isForm reports whether the request body is a URL-encoded form.
func isForm(r *http.Request) bool {
	t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	return t == "application/x-www-form-urlencoded"
}

// formAuth signs the request in from the `token` field of a form post when it has no Authorization header.
// Anything else passes through unchanged; RequireAuth decides afterwards.
func formAuth(e *core.RequestEvent) error {
	if e.Auth == nil && e.Request.Method == http.MethodPost && isForm(e.Request) {
		if err := e.Request.ParseForm(); err == nil {
			if token := e.Request.PostForm.Get("token"); token != "" {
				if rec, err := e.App.FindAuthRecordByToken(token, core.TokenTypeAuth); err == nil && rec.Collection().Name == "users" {
					e.Auth = rec
				}
			}
		}
	}
	return e.Next()
}
