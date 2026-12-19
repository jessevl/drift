// @file quota_test.go
// @description The WebDAV quota properties (RFC 4331) over HTTP: used and available bytes on folders, only when asked by name.
package webdav_test

import (
	"regexp"
	"strconv"
	"strings"
	"testing"

	"drift/internal/config"
)

const quotaBody = `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:quota-available-bytes/><D:quota-used-bytes/></D:prop></D:propfind>`

var (
	quotaUsedRe      = regexp.MustCompile(`<D:quota-used-bytes[^>]*>(\d+)</D:quota-used-bytes>`)
	quotaAvailableRe = regexp.MustCompile(`<D:quota-available-bytes[^>]*>(\d+)</D:quota-available-bytes>`)
)

// figure reads one quota figure out of a multistatus body; ok is false when the server did not give it.
func figure(re *regexp.Regexp, body string) (int64, bool) {
	m := re.FindStringSubmatch(body)
	if m == nil {
		return 0, false
	}
	n, _ := strconv.ParseInt(m[1], 10, 64)
	return n, true
}

func TestQuotaPropertiesFollowTheWorkspaceLimit(t *testing.T) {
	const limit = 1 << 20
	e := newEnv(t, config.Config{DefaultQuotaBytes: limit})
	if r := e.do("PUT", e.at("/a.bin"), strings.Repeat("x", 3000)); r.Status != 201 {
		t.Fatalf("PUT = %d %s", r.Status, r.Body)
	}
	e.do("MKCOL", e.at("/sub"), "")

	for _, p := range []string{"/", "/sub"} {
		r := e.do("PROPFIND", e.at(p), quotaBody, "Depth", "0")
		if r.Status != 207 {
			t.Fatalf("PROPFIND %s = %d %s", p, r.Status, r.Body)
		}
		used, okUsed := figure(quotaUsedRe, r.Body)
		available, okAvailable := figure(quotaAvailableRe, r.Body)
		if !okUsed || !okAvailable || used != 3000 || available != limit-3000 {
			t.Errorf("%s: used %d (%v), available %d (%v); want 3000 and %d\n%s", p, used, okUsed, available, okAvailable, limit-3000, r.Body)
		}
		if strings.Contains(r.Body, "404") {
			t.Errorf("%s: a quota property was answered as not found:\n%s", p, r.Body)
		}
	}
}

func TestQuotaPropertiesWithoutALimitGiveTheFreeDiskSpaceToAnAdminOnly(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("PUT", e.at("/a.bin"), strings.Repeat("x", 500))
	setRole := func(owner, admin bool) {
		u, err := e.s.App.FindRecordById("users", e.user.Id)
		if err != nil {
			t.Fatal(err)
		}
		u.Set("owner", owner)
		u.Set("admin", admin)
		if err := e.s.App.Save(u); err != nil {
			t.Fatal(err)
		}
	}
	// A member who is not an admin still sees what the workspace uses, but nothing about the host's disk.
	setRole(false, false)
	r := e.do("PROPFIND", e.at("/"), quotaBody, "Depth", "0")
	used, okUsed := figure(quotaUsedRe, r.Body)
	if _, okAvailable := figure(quotaAvailableRe, r.Body); !okUsed || used != 500 || okAvailable {
		t.Errorf("member: used %d (%v), available given %v; want 500 and no available\n%s", used, okUsed, okAvailable, r.Body)
	}
	// The test app stores files in a temporary folder on a real disk, so the free space of that disk is the answer.
	for name, role := range map[string][2]bool{"owner": {true, false}, "admin": {false, true}} {
		setRole(role[0], role[1])
		r = e.do("PROPFIND", e.at("/"), quotaBody, "Depth", "0")
		if available, ok := figure(quotaAvailableRe, r.Body); !ok || available <= 0 {
			t.Errorf("%s: available = %d (%v), want the free space of the disk\n%s", name, available, ok, r.Body)
		}
	}
}

func TestQuotaPropertiesAreOnlyAnsweredWhenAsked(t *testing.T) {
	e := newEnv(t, config.Config{DefaultQuotaBytes: 1 << 20})
	e.do("PUT", e.at("/a.bin"), "x")
	e.do("MKCOL", e.at("/sub"), "")

	// allprop (no body, and the explicit form): RFC 4331 keeps the quota properties out of it.
	for _, body := range []string{"", `<D:propfind xmlns:D="DAV:"><D:allprop/></D:propfind>`} {
		if r := e.do("PROPFIND", e.at("/"), body, "Depth", "1"); r.Status != 207 || strings.Contains(r.Body, "quota-") {
			t.Errorf("allprop (%q) = %d, carries quota properties:\n%s", body, r.Status, r.Body)
		}
	}

	// Asked by name at depth 1: every folder answers, a file does not have them.
	r := e.do("PROPFIND", e.at("/"), quotaBody, "Depth", "1")
	folders, files := 0, 0
	for _, part := range strings.Split(r.Body, "<D:response>")[1:] {
		href := part[strings.Index(part, "<D:href>")+len("<D:href>") : strings.Index(part, "</D:href>")]
		_, has := figure(quotaUsedRe, part)
		if strings.HasSuffix(href, "/") {
			folders++
			if !has {
				t.Errorf("folder %s did not answer quota-used-bytes:\n%s", href, part)
			}
		} else {
			files++
			if has || !strings.Contains(part, "404") {
				t.Errorf("file %s answered a quota property:\n%s", href, part)
			}
		}
	}
	if folders < 2 || files != 1 {
		t.Errorf("saw %d folders and %d files, want the root, sub and a.bin at least:\n%s", folders, files, r.Body)
	}

	// The properties are computed: a client cannot set them.
	patch := `<D:propertyupdate xmlns:D="DAV:"><D:set><D:prop><D:quota-used-bytes>1</D:quota-used-bytes></D:prop></D:set></D:propertyupdate>`
	if r := e.do("PROPPATCH", e.at("/sub"), patch); !strings.Contains(r.Body, "403") {
		t.Errorf("setting a quota property = %d %s, want 403 inside the multistatus", r.Status, r.Body)
	}
}
