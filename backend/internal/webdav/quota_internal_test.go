// @file quota_internal_test.go
// @description The arithmetic of the WebDAV quota properties and the reading of a PROPFIND body for them.
package webdav

import "testing"

func TestQuotaFigures(t *testing.T) {
	cases := []struct {
		name                  string
		used, limit, diskFree int64
		diskKnown             bool
		want                  int64
		known                 bool
	}{
		{"limit, room on the disk", 30, 100, 1000, true, 70, true},
		{"limit, disk nearly full: the disk is not mixed in", 30, 100, 20, true, 70, true},
		{"limit, files on S3", 30, 100, 0, false, 70, true},
		{"over the limit", 130, 100, 1000, true, 0, true},
		{"no limit, a disk", 30, 0, 1000, true, 1000, true},
		{"no limit, files on S3", 30, 0, 0, false, 0, false},
	}
	for _, c := range cases {
		got, known := quotaFigures(c.used, c.limit, c.diskFree, c.diskKnown)
		if got != c.want || known != c.known {
			t.Errorf("%s: %d, %v; want %d, %v", c.name, got, known, c.want, c.known)
		}
	}
}

func TestAsksQuota(t *testing.T) {
	cases := map[string]bool{
		"": false,
		`<D:propfind xmlns:D="DAV:"><D:allprop/></D:propfind>`:                                                     false,
		`<D:propfind xmlns:D="DAV:"><D:prop><D:getlastmodified/></D:prop></D:propfind>`:                            false,
		`<D:propfind xmlns:D="DAV:"><D:prop><D:quota-available-bytes/><D:quota-used-bytes/></D:prop></D:propfind>`: true,
		`<propfind xmlns="DAV:"><prop><quota-used-bytes/></prop></propfind>`:                                       true,
		// Another namespace's property of the same name is not ours.
		`<D:propfind xmlns:D="DAV:" xmlns:x="urn:x"><D:prop><x:quota-used-bytes/></D:prop></D:propfind>`: false,
		`<D:propfind xmlns:D="DAV:"><D:prop><D:quota-used-bytes/>`:                                       true,
		`quota- but not XML`: false,
	}
	for body, want := range cases {
		if got := asksQuota([]byte(body)); got != want {
			t.Errorf("asksQuota(%q) = %v, want %v", body, got, want)
		}
	}
}
