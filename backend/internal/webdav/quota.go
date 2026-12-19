// @file quota.go
// @description The space a workspace uses and has left, as the WebDAV quota properties of RFC 4331 (DAV:quota-used-bytes, DAV:quota-available-bytes) on every folder.
// Used by: props.go (DeadProps), server.go (asksQuota).
//
// Clients that show a mounted server's capacity (Finder, GNOME and KDE file managers, davfs2, rclone about) ask for
// these two by name. Without them they show nothing, or a made-up figure. The properties are answered only when the
// request names one: the RFC says they should not be part of allprop, and a plain listing must not pay for them.
// Windows Explorer never asks: its WebDAV client always shows the figures of the PC's own system drive, whatever a
// server says (docs/guides/WEBDAV.md).
package webdav

import (
	"bytes"
	"encoding/xml"
	"path/filepath"
	"strconv"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"golang.org/x/net/webdav"

	"drift/internal/accounts"
)

const davNS = "DAV:"

var (
	quotaUsedName      = xml.Name{Space: davNS, Local: "quota-used-bytes"}
	quotaAvailableName = xml.Name{Space: davNS, Local: "quota-available-bytes"}
)

// asksQuota reports whether a PROPFIND body names a quota property. An empty body is allprop, which does not.
func asksQuota(body []byte) bool {
	if !bytes.Contains(body, []byte("quota-")) {
		return false
	}
	dec := xml.NewDecoder(bytes.NewReader(body))
	for {
		tok, err := dec.Token()
		if err != nil {
			return false
		}
		if start, ok := tok.(xml.StartElement); ok && (start.Name == quotaUsedName || start.Name == quotaAvailableName) {
			return true
		}
	}
}

// quotaFigures is what a workspace uses and how much more it may store. With a limit, available is what the limit
// leaves (never below 0) and nothing about the disk is mixed in. Without one it is the free space where the files
// are stored, but only when diskKnown (the caller passes it for an admin of the instance, and the files are not on
// S3): free space of the host is not for every member to read. When neither exists known is false and the property is
// left out, which the RFC reads as "not limited by a quota".
func quotaFigures(used, limit, diskFree int64, diskKnown bool) (available int64, known bool) {
	if limit > 0 {
		return max(limit-used, 0), true
	}
	if diskKnown {
		return max(diskFree, 0), true
	}
	return 0, false
}

// diskFree is the free space where the files are stored: the app's storage folder, and unknown when the files are on
// S3.
func (s *Server) diskFree() (int64, bool) { return StorageFree(s.app) }

// StorageFree is the free space where the app stores files; ok is false on S3 or when it cannot be read.
func StorageFree(app core.App) (int64, bool) {
	if app.Settings().S3.Enabled {
		return 0, false
	}
	return freeBytes(filepath.Join(app.DataDir(), "storage"))
}

// quotaProps are the quota properties of a folder when the request asked for them, read once per request.
func (p propStore) quotaProps() (map[xml.Name]webdav.Property, error) {
	f := p.fsys
	if !f.quotaAsked || !p.n.Dir {
		return nil, nil
	}
	f.quotaOnce.Do(func() {
		used, limit, err := f.s.svc.Usage(f.ws)
		if err != nil {
			f.quotaErr = err
			return
		}
		var free int64
		var ok bool
		if limit <= 0 {
			// Only an admin of the instance (the owner, or an account Yard made an admin) sees the host's free space.
			if u, err := f.s.app.FindRecordById("users", f.actor); err == nil && accounts.IsAdmin(u) {
				free, ok = f.s.diskFree()
			}
		}
		f.quota = map[xml.Name]webdav.Property{
			quotaUsedName: {XMLName: quotaUsedName, InnerXML: []byte(strconv.FormatInt(used, 10))},
		}
		if available, known := quotaFigures(used, limit, free, ok); known {
			f.quota[quotaAvailableName] = webdav.Property{XMLName: quotaAvailableName, InnerXML: []byte(strconv.FormatInt(available, 10))}
		}
	})
	return f.quota, f.quotaErr
}
