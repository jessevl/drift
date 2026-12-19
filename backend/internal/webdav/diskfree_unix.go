//go:build linux || darwin

// @file diskfree_unix.go
// @description Free space of the filesystem a folder is on (statfs), for the WebDAV quota properties.
// Used by: quota.go.
package webdav

import "syscall"

// freeBytes is what an unprivileged writer may still store on dir's filesystem; ok is false when it cannot be read.
func freeBytes(dir string) (int64, bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(dir, &st); err != nil {
		return 0, false
	}
	return int64(st.Bavail) * int64(st.Bsize), true
}
