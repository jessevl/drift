//go:build !linux && !darwin

// @file diskfree_other.go
// @description Free space is not measured on other systems; the WebDAV quota properties then follow the limit alone.
// Used by: quota.go.
package webdav

func freeBytes(string) (int64, bool) { return 0, false }
