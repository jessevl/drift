// @file memory_test.go
// @description The soft memory limit: GOMEMLIMIT wins, DRIFT_MEMORY_LIMIT_MB is next, the default is applied otherwise; ReleaseSoon collapses a burst of calls into one release.
package memory

import (
	"runtime/debug"
	"testing"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestConfigureLimit(t *testing.T) {
	old := debug.SetMemoryLimit(-1)
	t.Cleanup(func() { debug.SetMemoryLimit(old) })
	if got := Configure(env(nil)); got != DefaultLimit || debug.SetMemoryLimit(-1) != DefaultLimit {
		t.Errorf("default: %d", got)
	}
	if got := Configure(env(map[string]string{"DRIFT_MEMORY_LIMIT_MB": "100"})); got != 100<<20 {
		t.Errorf("override: %d", got)
	}
	if got := Configure(env(map[string]string{"DRIFT_MEMORY_LIMIT_MB": "junk"})); got != DefaultLimit {
		t.Errorf("junk: %d", got)
	}
	debug.SetMemoryLimit(777 << 20)
	if got := Configure(env(map[string]string{"GOMEMLIMIT": "777MiB"})); got != 777<<20 {
		t.Errorf("GOMEMLIMIT must be left alone: %d", got)
	}
}

func TestReleaseSoonDebounces(t *testing.T) {
	for i := 0; i < 100; i++ {
		ReleaseSoon()
	}
	mu.Lock()
	defer mu.Unlock()
	if timer == nil {
		t.Fatal("no timer")
	}
}
