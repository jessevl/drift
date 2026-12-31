// @file authz_matrix_test.go
// @description The endpoint authorization matrix: every route of the assembled router against anonymous, non-member, member, admin and owner callers. A route with no row in the table fails the test, so a new endpoint cannot ship without a decision.
// Used by: make check (go test ./internal/server).
//
// Each route has one policy (below). The test builds a workspace with an owner, an admin, a member and an outsider, then
// calls the route as each of them with valid ids in the path and a body naming the workspace. "Allowed" means the answer is
// not 401 or 403 (a 400 for the empty body is fine: authorization comes first); "denied" means 401 for no credentials and
// 403 for a signed-in caller, or 404 where the route hides the existence of the item.
package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/config"
	"drift/internal/testutil"
)

type policy int

const (
	// public: anybody, signed in or not (health, config, sign-in flows, the app shell).
	public policy = iota
	// token: the request authorizes itself with a link token, a download token or a WebDAV app password; with none it is refused.
	token
	// user: any signed-in user, no workspace involved.
	user
	// member, admin, owner: a signed-in member of the workspace with at least that role.
	member
	admin
	owner
	// superuser: PocketBase's admin API; no regular user, whatever the role, gets in.
	superuser
	// rules: PocketBase's record API; the collection's access rules decide (rules_test.go in each package covers them).
	rules
)

func (p policy) String() string {
	return [...]string{"public", "token", "user", "member", "admin", "owner", "superuser", "rules"}[p]
}

// matrix is the decision for every route. Add a row when a route is added; the test names the missing ones.
var matrix = map[routeKey]policy{
	// The app shell and probes.
	"/":                               public,
	"GET /{path...}":                  public,
	"GET /_/extensions.js":            superuser, // the admin UI is off unless DRIFT_ALLOW_ADMIN_UI is set: refused for everyone
	"GET /api/config":                 public,
	"POST /api/setup/claim":           token, // Yard's X-Setup-Token; 404 without DRIFT_SETUP_TOKEN
	"GET /api/claim/{token}":          token,
	"POST /api/claim/{token}/accept":  token,
	"GET /api/health":                 public,
	"GET /api/oauth2-redirect":        public,
	"POST /api/oauth2-redirect":       public,
	"GET /api/realtime":               public, // the stream opens anonymously; topics are authorized one by one (internal/realtime tests)
	"POST /api/realtime":              public,
	"GET /api/places/search":          user,  // a city lookup in the bundled gazetteer; no workspace data
	"GET /api/photos/settings":        user,  // the map background and whether a street service is set; the address is only in the server owner's answer
	"PUT /api/photos/settings":        owner, // the SERVER owner (users.owner), who is the owner of the workspace built here
	"GET /api/packs":                  owner, // data packs are server-wide: the server owner only (same note)
	"POST /api/packs/{name}/download": owner,
	"POST /api/packs/{name}/remove":   owner,
	// Compass (docs/api/compass.md): what the app may show and the AI work on a workspace's items are for its members;
	// the address, token and switches are server-wide, so the server owner only (as the street service above).
	"GET /api/compass":          user,
	"GET /api/compass/search":   member,
	"POST /api/compass/rewrite": member,
	"POST /api/compass/write":   member,
	"GET /api/compass/settings": owner,
	"PUT /api/compass/settings": owner,
	"POST /api/compass/test":    owner,
	"POST /api/compass/catchup": owner,
	"GET /api/compass/usage":    owner,
	// People (docs/api/people.md): every member reads and names people; only the workspace owner switches it on or off.
	"GET /api/people/settings":         member,
	"PATCH /api/people/settings":       owner,
	"GET /api/photos/folders":          member,
	"PUT /api/photos/folders":          owner,
	"POST /api/people/analyse-now":     owner,
	"POST /api/people/notice":          member,
	"GET /api/people/review":           member,
	"POST /api/people/merge":           member,
	"POST /api/people/hide":            member,
	"GET /api/people":                  member,
	"GET /api/people/{id}":             member,
	"PATCH /api/people/{id}":           member,
	"DELETE /api/people/{id}":          member,
	"GET /api/faces":                   member,
	"POST /api/faces":                  member,
	"PATCH /api/faces/{id}":            member,
	"DELETE /api/faces/{id}":           member,
	"GET /api/faces/{id}/thumb":        member, // <img> sends a token minted for a member; without one it is the sign-in
	"GET /api/unsplash/search":         user,   // proxies the operator's Unsplash key; no workspace data
	"POST /api/unsplash/download":      user,
	"GET /api/suite/info":              public, // managed or not, and Yard's address
	"POST /api/suite/signin":           public, // Yard's id token authorizes it; 404 standalone
	"GET /api/suite/me":                user,   // the signed-in person's Drift role and the household workspace
	"GET /api/suite/roles":             token,  // Yard's push key (Authorization: Suite ...); 404 standalone
	"GET /api/suite/people":            token,
	"PUT /api/suite/people/{sub}":      token,
	"DELETE /api/suite/people/{sub}":   token,
	"GET /api/suite/dbadmin":           token,
	"PUT /api/suite/dbadmin":           token,
	"DELETE /api/suite/dbadmin":        token,
	"GET /api/suite/config":            token, // the gate's public names
	"PUT /api/suite/config":            token,
	"POST /api/suite/restore/plan":     token, // Yard's push key; restores chosen files from a backup into Drift; 404 standalone
	"PUT /api/suite/restore/blob":      token,
	"POST /api/suite/restore/apply":    token,
	"GET /api/suite/apps":              user,   // the suite apps Yard installed (DRIFT_SUITE_APPS); no workspace data
	"POST /api/blobs/tokens":           user,   // a token is minted per hash only when the caller can read it (blobs.CanRead)
	"POST /api/workspaces/{id}/known":  member, // which hashes the workspace already holds (blobs.known)
	"GET /api/items/{id}/entry":        token,  // loads through <img>: a blob token or the Authorization header
	"GET /api/items/{id}/pages/{page}": token,
	"POST /api/users/lookup":           user,
	"POST /api/files/token":            user,
	"DELETE /api/account":              user,
	"GET /api/app-passwords":           user,
	"POST /api/app-passwords":          user,
	"PATCH /api/app-passwords/{id}":    user,
	"POST /api/devices/grants":         user,   // a signed-in person makes a one-time link code
	"POST /api/devices/claim":          public, // the one-time code (and its verifier) authorizes it; one 400 for every failure
	"POST /api/devices/session":        public, // the device secret authorizes it; one 401 for every failure
	"DELETE /api/app-passwords/{id}":   user,
	"GET /api/jobs/{id}":               user,   // the job's own member check follows (internal/jobs tests)
	"GET /api/workspaces/{id}/export":  member, // the whole workspace as a zip
	"POST /api/workspaces/{id}/export": member, // the same, started by the browser's own download (token in the form body)

	// Sign-in flows of PocketBase's auth collections.
	"GET /api/collections/{collection}/auth-methods":            public,
	"POST /api/collections/{collection}/auth-with-oauth2":       token, // not enabled on the users collection: always refused
	"POST /api/collections/{collection}/auth-with-otp":          token, // not enabled on the users collection: always refused
	"POST /api/collections/{collection}/auth-with-password":     public,
	"POST /api/collections/{collection}/confirm-email-change":   public,
	"POST /api/collections/{collection}/confirm-password-reset": token, // removed: always 404 (passwords are reset by Yard or the environment)
	"POST /api/collections/{collection}/confirm-verification":   public,
	"POST /api/collections/{collection}/request-otp":            token, // not enabled on the users collection: always refused
	"POST /api/collections/{collection}/request-password-reset": token, // removed: always 404
	"POST /api/collections/{collection}/request-verification":   public,
	"POST /api/collections/{collection}/auth-refresh":           user,
	"POST /api/collections/{collection}/request-email-change":   user,

	// PocketBase's record API: the collection rules decide.
	"GET /api/collections/{collection}/records":         rules,
	"GET /api/collections/{collection}/records/{id}":    rules,
	"POST /api/collections/{collection}/records":        rules,
	"PATCH /api/collections/{collection}/records/{id}":  rules,
	"DELETE /api/collections/{collection}/records/{id}": rules,
	"POST /api/batch": rules,
	"GET /api/files/{collection}/{recordId}/{filename}": rules,

	// PocketBase's admin API.
	"DELETE /api/backups/{key}":                           superuser,
	"GET /api/backups":                                    superuser,
	"GET /api/backups/{key}":                              superuser,
	"POST /api/backups":                                   superuser,
	"POST /api/backups/upload":                            superuser,
	"POST /api/backups/{key}/restore":                     superuser,
	"DELETE /api/collections/{collection}":                superuser,
	"DELETE /api/collections/{collection}/truncate":       superuser,
	"GET /api/collections":                                superuser,
	"GET /api/collections/meta/oauth2-providers":          superuser,
	"GET /api/collections/meta/scaffolds":                 superuser,
	"GET /api/collections/{collection}":                   superuser,
	"PATCH /api/collections/{collection}":                 superuser,
	"POST /api/collections":                               superuser,
	"POST /api/collections/meta/dry-run-view":             superuser,
	"POST /api/collections/{collection}/impersonate/{id}": superuser,
	"PUT /api/collections/import":                         superuser,
	"GET /api/crons":                                      superuser,
	"POST /api/crons/{id}":                                superuser,
	"DELETE /api/logs":                                    superuser,
	"GET /api/logs":                                       superuser,
	"GET /api/logs/stats":                                 superuser,
	"GET /api/logs/{id}":                                  superuser,
	"GET /api/settings":                                   superuser,
	"PATCH /api/settings":                                 superuser,
	"POST /api/settings/apple/generate-client-secret":     superuser,
	"POST /api/settings/test/email":                       superuser,
	"POST /api/settings/test/s3":                          superuser,
	"POST /api/sql":                                       superuser,

	// Public links, file requests and public forms: the link token is the credential.
	"DELETE /api/public/r-tus/{path...}":                token,
	"HEAD /api/public/r-tus/{path...}":                  token,
	"OPTIONS /api/public/r-tus/{path...}":               public, // CORS preflight carries no credentials
	"PATCH /api/public/r-tus/{path...}":                 token,
	"POST /api/public/r-tus/{path...}":                  token,
	"GET /api/public/r/{token}":                         token,
	"POST /api/public/r/{token}/upload":                 token,
	"GET /api/public/s/{token}":                         token,
	"GET /api/public/s/{token}/items/{id}":              token,
	"GET /api/public/s/{token}/items/{id}/assets/{sha}": token,
	"GET /api/public/s/{token}/items/{id}/children":     token,
	"GET /api/public/s/{token}/items/{id}/content":      token,
	"GET /api/public/s/{token}/items/{id}/download":     token,
	"GET /api/public/s/{token}/items/{id}/page":         token,
	"GET /api/public/s/{token}/items/{id}/source":       token,
	"GET /api/public/s/{token}/zip":                     token,
	"POST /api/public/s/{token}/unlock":                 token,
	"GET /api/public/f/{token}":                         token,
	"POST /api/public/f/{token}/submit":                 token,
	"POST /api/public/f/{token}/upload":                 token,
	"GET /api/blobs/{sha}":                              token, // a download token or the Authorization header

	// WebDAV: HTTP Basic with an app password.
	"COPY /dav/{workspace}":                token,
	"COPY /dav/{workspace}/{path...}":      token,
	"DELETE /dav/{workspace}":              token,
	"DELETE /dav/{workspace}/{path...}":    token,
	"GET /dav/{workspace}":                 token,
	"GET /dav/{workspace}/{path...}":       token,
	"HEAD /dav/{workspace}":                token,
	"HEAD /dav/{workspace}/{path...}":      token,
	"LOCK /dav/{workspace}":                token,
	"LOCK /dav/{workspace}/{path...}":      token,
	"MKCOL /dav/{workspace}":               token,
	"MKCOL /dav/{workspace}/{path...}":     token,
	"MOVE /dav/{workspace}":                token,
	"MOVE /dav/{workspace}/{path...}":      token,
	"OPTIONS /dav/{workspace}":             public,
	"OPTIONS /dav/{workspace}/{path...}":   public,
	"PROPFIND /dav/{workspace}":            token,
	"PROPFIND /dav/{workspace}/{path...}":  token,
	"PROPPATCH /dav/{workspace}":           token,
	"PROPPATCH /dav/{workspace}/{path...}": token,
	"PUT /dav/{workspace}":                 token,
	"PUT /dav/{workspace}/{path...}":       token,
	"UNLOCK /dav/{workspace}":              token,
	"UNLOCK /dav/{workspace}/{path...}":    token,

	// Resumable uploads: the first request names the workspace; later ones carry the upload id the first returned.
	"DELETE /api/uploads/{path...}":  token,
	"HEAD /api/uploads/{path...}":    token,
	"OPTIONS /api/uploads/{path...}": user,
	"PATCH /api/uploads/{path...}":   token,
	"POST /api/uploads/{path...}":    token,

	// Linked folders: owners choose who sees one; file reads authorize with a folder token or the sign-in; every other
	// write is refused for everybody (the folders are read-only), which the matrix reads as "no regular user gets in".
	"GET /api/linked/{workspace}/{name}/access":       owner,
	"PUT /api/linked/{workspace}/{name}/access":       owner,
	"GET /api/linked/{workspace}/{name}/file":         token,
	"GET /api/linked/{workspace}/{name}/thumb":        token,
	"POST /api/linked/{workspace}/{name}/{rest...}":   superuser,
	"PUT /api/linked/{workspace}/{name}/{rest...}":    superuser,
	"PATCH /api/linked/{workspace}/{name}/{rest...}":  superuser,
	"DELETE /api/linked/{workspace}/{name}/{rest...}": superuser,

	// Workspace administration: the owner.
	"DELETE /api/workspaces/{workspaceId}":        owner,
	"POST /api/workspaces/{workspaceId}/transfer": owner,

	// Links and requests another member made may be changed by an admin of the workspace.
	// The document editor's editing snapshot is any member's.
	"GET /api/office/editing":   member,
	"DELETE /api/requests/{id}": admin,
	"PATCH /api/requests/{id}":  admin,
	"DELETE /api/shares/{id}":   admin,
	"PATCH /api/shares/{id}":    admin,
}

// memberRoutes are the workspace-scoped routes that need any member. They are listed by prefix to keep the table short:
// the test still fails for a route that matches none of the rows above or these prefixes.
var memberPrefixes = []string{
	"/api/albums/", "/api/archive/", "/api/assets/", "/api/bases/", "/api/blobs", "/api/download/", "/api/duplicates",
	"/api/folders/", "/api/items/", "/api/linked", "/api/me/", "/api/media", "/api/memories", "/api/places/", "/api/search",
	"/api/smart/", "/api/tasks/", "/api/trash", "/api/unsplash/", "/api/uploads/batch", "/api/uploads/known", "/api/workspaces/",
}

func policyOf(k routeKey) (policy, bool) {
	if p, ok := matrix[k]; ok {
		return p, true
	}
	_, path, _ := strings.Cut(string(k), " ")
	for _, prefix := range memberPrefixes {
		if strings.HasPrefix(path, prefix) {
			return member, true
		}
	}
	return 0, false
}

// world is the fixture one request runs against.
type authzWorld struct {
	s                                     *testutil.Server
	ws                                    *core.Record
	owner, admin, member, outsider        *core.Record
	tokens                                map[string]string
	item, folder, base, album, share, req string
	appPassword                           string
}

func (w *authzWorld) call(method, url, who, body string) *httpResult {
	return w.callAs(method, url, who, body, "")
}

func (w *authzWorld) callAs(method, url, who, body, contentType string) *httpResult {
	rec := w.s.Do(testutil.Request{Method: method, URL: url, Token: w.tokens[who], Body: body, ContentType: contentType})
	return &httpResult{code: rec.Code, body: rec.Body.String()}
}

type httpResult struct {
	code int
	body string
}

func (w *authzWorld) post(url, who, body string) map[string]any {
	r := w.call("POST", url, who, body)
	var out map[string]any
	_ = json.Unmarshal([]byte(r.body), &out)
	return out
}

// reset recreates the fixtures a previous (allowed, possibly destructive) request may have removed.
func (w *authzWorld) reset(t *testing.T) {
	t.Helper()
	w.folder = testutil.CreateItem(t, w.s.App, w.ws, "", fmt.Sprintf("Folder %d", counter()), "folder").Id
	w.item = testutil.CreateItem(t, w.s.App, w.ws, w.folder, fmt.Sprintf("Page %d", counter()), "page").Id
	w.base = testutil.CreateItem(t, w.s.App, w.ws, "", fmt.Sprintf("Base %d", counter()), "base").Id
	w.album = testutil.CreateItem(t, w.s.App, w.ws, "", fmt.Sprintf("Album %d", counter()), "album").Id
	w.share = nested(w.post("/api/items/"+w.item+"/shares", "owner", `{}`), "share")
	w.req = nested(w.post("/api/folders/"+w.folder+"/requests", "owner", `{"title":"Send"}`), "request")
}

// nested reads out[key].id.
func nested(out map[string]any, key string) string {
	if m, ok := out[key].(map[string]any); ok {
		id, _ := m["id"].(string)
		return id
	}
	return ""
}

var seq int

func counter() int { seq++; return seq }

// fill replaces the path parameters with ids that exist, so a refusal comes from authorization and not from a missing row.
func (w *authzWorld) fill(k routeKey) string {
	_, path, _ := strings.Cut(string(k), " ")
	if path == "" {
		path = string(k)
	}
	pick := func(param string) string {
		switch {
		case param == "workspaceId" || param == "workspace":
			return w.ws.Id
		case param == "collection":
			if strings.Contains(path, "/auth") || strings.Contains(path, "request-") || strings.Contains(path, "confirm-") || strings.Contains(path, "impersonate") {
				return "users"
			}
			return "items"
		case param == "id":
			switch {
			case strings.HasPrefix(path, "/api/workspaces/"):
				return w.ws.Id
			case strings.HasPrefix(path, "/api/bases/"):
				return w.base
			case strings.HasPrefix(path, "/api/albums/"):
				return w.album
			case strings.HasPrefix(path, "/api/folders/"):
				return w.folder
			case strings.HasPrefix(path, "/api/shares/"):
				return w.share
			case strings.HasPrefix(path, "/api/requests/"):
				return w.req
			case strings.HasPrefix(path, "/api/app-passwords/"):
				return w.appPassword
			case strings.HasPrefix(path, "/api/collections/") && strings.Contains(path, "/records/"):
				return w.item
			case strings.HasPrefix(path, "/api/items/"), strings.Contains(path, "/items/{id}"):
				return w.item
			}
			return "unknownid0000000"
		}
		return "x"
	}
	out := path
	for {
		i := strings.Index(out, "{")
		if i < 0 {
			break
		}
		j := strings.Index(out[i:], "}") + i
		name := strings.TrimSuffix(out[i+1:j], "...")
		out = out[:i] + pick(name) + out[j+1:]
	}
	sep := "?"
	if strings.Contains(out, "?") {
		sep = "&"
	}
	if strings.HasPrefix(out, "/api/") && !strings.Contains(out, "/api/collections") {
		out += sep + "workspace=" + w.ws.Id
	}
	return out
}

func (w *authzWorld) body(method string) string {
	if method == http.MethodGet || method == http.MethodHead {
		return ""
	}
	return `{"workspace":"` + w.ws.Id + `"}`
}

// bodyFor gives the routes that read their ids before they check the workspace a body that names real ones, so a
// refusal comes from the membership check and not from validation.
func (w *authzWorld) bodyFor(k routeKey, method string) (body, contentType string) {
	ws := `"workspace":"` + w.ws.Id + `"`
	ids := `"ids":["` + w.item + `"]`
	switch string(k) {
	case "POST /api/archive/compress":
		return `{` + ws + `,` + ids + `,"name":"x"}`, ""
	case "POST /api/download/zip":
		return `{` + ws + `,` + ids + `}`, ""
	case "POST /api/items/copy", "POST /api/items/move":
		return `{` + ws + `,` + ids + `,"target":"` + w.folder + `"}`, ""
	case "POST /api/blobs/tokens":
		return `{` + ws + `,"hashes":["` + strings.Repeat("a", 64) + `"]}`, ""
	case "POST /api/folders/ensure":
		return `{` + ws + `,"parent":"","paths":["a/b"]}`, ""
	case "POST /api/uploads/known":
		return `{` + ws + `,"parent":"","files":[{"name":"a.txt","size":1}]}`, ""
	case "POST /api/duplicates/keep":
		return `{` + ws + `,"item":"` + w.item + `"}`, ""
	case "POST /api/items/{id}/image-edit":
		return `{` + ws + `,"version":"x","rotate":90}`, ""
	case "POST /api/blobs", "POST /api/uploads/batch":
		const boundary = "authzmatrix"
		return "--" + boundary + "\r\nContent-Disposition: form-data; name=\"workspace\"\r\n\r\n" + w.ws.Id + "\r\n--" + boundary +
				"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--" + boundary + "--\r\n",
			"multipart/form-data; boundary=" + boundary
	}
	return w.body(method), ""
}

// status classes
func isRefused(code int) bool { return code == http.StatusUnauthorized || code == http.StatusForbidden }

func TestEveryRouteHasAnAuthorizationDecision(t *testing.T) {
	var r *router.Router[*core.RequestEvent]
	_ = newTestServerWith(t, config.Config{}, func(app *tests.TestApp) { captureRouter(app, &r) })
	routes := listRoutes(r)
	seen := map[routeKey]bool{}
	var missing []string
	for _, k := range routes {
		seen[k] = true
		if _, ok := policyOf(k); !ok {
			missing = append(missing, string(k))
		}
	}
	if len(missing) > 0 {
		t.Errorf("routes without a row in the authorization matrix (add them to authz_matrix_test.go):\n  %s", strings.Join(missing, "\n  "))
	}
	var stale []string
	for k := range matrix {
		if !seen[k] {
			stale = append(stale, string(k))
		}
	}
	sort.Strings(stale)
	if len(stale) > 0 {
		t.Errorf("rows for routes that no longer exist:\n  %s", strings.Join(stale, "\n  "))
	}
}

func TestAuthorizationMatrix(t *testing.T) {
	var r *router.Router[*core.RequestEvent]
	s := newTestServerWith(t, config.Config{}, func(app *tests.TestApp) { captureRouter(app, &r) })
	w := &authzWorld{s: s, tokens: map[string]string{}}
	w.owner = testutil.CreateUser(t, s.App, "owner@example.com")
	w.admin = testutil.CreateUser(t, s.App, "admin@example.com")
	w.member = testutil.CreateUser(t, s.App, "member@example.com")
	w.outsider = testutil.CreateUser(t, s.App, "outsider@example.com")
	w.ws = testutil.CreateWorkspace(t, s.App, w.owner, "Team")
	testutil.AddMember(t, s.App, w.ws, w.admin, "admin")
	testutil.AddMember(t, s.App, w.ws, w.member, "member")
	testutil.CreateWorkspace(t, s.App, w.outsider, "Elsewhere")
	for name, u := range map[string]*core.Record{"owner": w.owner, "admin": w.admin, "member": w.member, "outsider": w.outsider} {
		w.tokens[name] = testutil.Token(t, u)
	}
	w.tokens["superuser"] = testutil.Token(t, newSuperuser(t, s.App))
	w.tokens["anonymous"] = ""
	pw := w.post("/api/app-passwords", "owner", `{"name":"matrix"}`)
	w.appPassword, _ = pw["id"].(string)

	for _, k := range listRoutes(r) {
		p, ok := policyOf(k)
		if !ok {
			continue // reported by TestEveryRouteHasAnAuthorizationDecision
		}
		method, _, _ := strings.Cut(string(k), " ")
		if method == string(k) || method == "" {
			method = http.MethodGet
		}
		if k == "GET /api/realtime" {
			continue // a server-sent event stream never ends; its topics are authorized in internal/realtime
		}
		t.Run(string(k), func(t *testing.T) {
			// Callers from the least to the most privileged, so a destructive route runs as the owner last.
			for _, who := range []string{"anonymous", "outsider", "member", "admin", "owner"} {
				w.reset(t)
				url := w.fill(k)
				body, contentType := w.bodyFor(k, method)
				res := w.callAs(method, url, who, body, contentType)
				if msg := judge(p, who, res.code, res.body); msg != "" {
					t.Errorf("%s %s as %s: %d (%s) %s", method, url, who, res.code, msg, truncate(res.body))
				}
			}
		})
	}
}

// judge says what is wrong with an answer, or "" when it is as the policy demands.
func judge(p policy, who string, code int, body string) string {
	refused := isRefused(code)
	switch p {
	case public:
		if refused || code >= 500 {
			return "a public route refused or failed"
		}
	case token:
		if code < 400 {
			return "answered without a credential"
		}
		if code >= 500 {
			return "failed"
		}
	case rules:
		if who == "anonymous" && code < 300 && code != http.StatusNoContent && !strings.Contains(body, `"items":[]`) {
			return "anonymous got through the collection rules"
		}
		if code >= 500 {
			return "failed"
		}
	case user:
		if who == "anonymous" && code != http.StatusUnauthorized {
			return "anonymous must get 401"
		}
		if who != "anonymous" && refused {
			return "a signed-in user was refused"
		}
	case superuser:
		if !refused {
			return "a non-superuser got through"
		}
	case member, admin, owner:
		allowed := map[string]int{"anonymous": -1, "outsider": -1, "member": 1, "admin": 2, "owner": 3}[who]
		need := map[policy]int{member: 1, admin: 2, owner: 3}[p]
		switch {
		case who == "anonymous":
			if code != http.StatusUnauthorized {
				return "anonymous must get 401"
			}
		case allowed < need:
			if code != http.StatusForbidden && code != http.StatusNotFound {
				return "must be refused with 403 or 404"
			}
		default:
			if refused {
				return "an allowed role was refused"
			}
		}
	}
	return ""
}

func truncate(s string) string {
	if len(s) > 160 {
		return s[:160]
	}
	return s
}
