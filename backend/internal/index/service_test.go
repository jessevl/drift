// @file service_test.go
// @description Tests for when the index is written: the change signals, the shutdown write and its time budget, the nightly job and the start-up write.
package index

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/index/indextest"
	"drift/internal/items"
	"drift/internal/uploads"
)

func stat(t *testing.T, f *indextest.Fixture) os.FileInfo {
	t.Helper()
	st, err := os.Stat(indexPath(f, f.Workspace.Id))
	if err != nil {
		t.Fatalf("stat index: %v", err)
	}
	return st
}

// written reports whether the index file was replaced between two stats (a rename gives it a new inode and time).
func written(a, b os.FileInfo) bool { return !os.SameFile(a, b) || !a.ModTime().Equal(b.ModTime()) }

func TestChangeSignals(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	other := f.Folder("", "Moved here")
	_ = other
	write(t, f, Options{})

	if res := write(t, f, Options{}); res.Written != 0 || res.Skipped != 2 {
		t.Fatalf("nothing changed, yet %+v", res)
	}

	steps := []struct {
		name   string
		change func()
		want   string // a row the new index must hold
	}{
		{"an upload", func() { f.Upload("Docs", "fresh.txt", "fresh", uploads.Suffix) }, "live\tfile\tDocs/fresh.txt\t"},
		{"a new version", func() { f.Upload("Docs", "fresh.txt", "fresher", uploads.Replace) }, "version\tfile\tDocs/fresh.txt\t"},
		{"a rename", func() {
			rec, err := f.App.FindRecordById("items", f.IDs["Docs/fresh.txt"])
			if err != nil {
				t.Fatal(err)
			}
			rec.Set("name", "renamed.txt")
			if err := f.App.Save(rec); err != nil {
				t.Fatal(err)
			}
		}, "live\tfile\tDocs/renamed.txt\t"},
		{"a move", func() {
			if _, err := items.Move(f.App, f.User.Id, []string{f.IDs["Docs/fresh.txt"]}, f.IDs["Moved here"], items.ConflictSuffix); err != nil {
				t.Fatal(err)
			}
		}, "live\tfile\tMoved here/renamed.txt\t"},
		{"a trash", func() {
			if _, err := items.SoftDelete(f.App, f.IDs["Docs/dup.txt"]); err != nil {
				t.Fatal(err)
			}
		}, "trash\tfile\tDocs/dup.txt\t"},
		{"a restore from the trash", func() {
			if _, err := items.Restore(f.App, f.IDs["Docs/old.txt"]); err != nil {
				t.Fatal(err)
			}
		}, "live\tfile\tDocs/old.txt\t"},
		{"a pruned version", func() {
			if _, err := f.App.DB().NewQuery("DELETE FROM file_versions WHERE item = {:id} AND id != (SELECT currentVersion FROM items WHERE id = {:id})").
				Bind(dbx.Params{"id": f.IDs["Docs/readme.md"]}).Execute(); err != nil {
				t.Fatal(err)
			}
		}, ""},
		{"a new folder", func() { f.Folder("", "Another empty folder") }, "live\tdir\tAnother empty folder\t"},
	}
	for _, s := range steps {
		before := readIndex(t, f)
		s.change()
		res := write(t, f, Options{})
		if res.Written != 1 {
			t.Errorf("%s: the index was not rewritten: %+v", s.name, res)
			continue
		}
		after := readIndex(t, f)
		if after == before {
			t.Errorf("%s: the new index equals the old one", s.name)
		}
		if s.want != "" && !strings.Contains(after, s.want) {
			t.Errorf("%s: the index lacks %q:\n%s", s.name, s.want, after)
		}
		if res := write(t, f, Options{}); res.Written != 0 {
			t.Errorf("%s: a second write with no change wrote again: %+v", s.name, res)
		}
	}
	if got := readIndex(t, f); strings.Contains(got, "version\tfile\tDocs/readme.md") {
		t.Errorf("the pruned version is still listed:\n%s", got)
	}
}

func TestShutdownWritesOnlyWhatChanged(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	var epoch uint64
	svc := Register(f.App, func() uint64 { return epoch })
	svc.Start()
	<-svc.bgDone
	first := stat(t, f)
	time.Sleep(20 * time.Millisecond)

	// The terminate hook is bound: a quiet stop writes nothing.
	if err := f.App.OnTerminate().Trigger(&core.TerminateEvent{App: f.App}); err != nil {
		t.Fatal(err)
	}
	if written(first, stat(t, f)) {
		t.Error("a quiet shutdown rewrote the index")
	}

	f.Upload("", "late.txt", "late", uploads.Suffix)
	if err := f.App.OnTerminate().Trigger(&core.TerminateEvent{App: f.App}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(readIndex(t, f), "late.txt") {
		t.Error("the shutdown did not write the new file")
	}

	// A structure change in this process makes the shutdown rewrite even when the marks did not move.
	second := stat(t, f)
	time.Sleep(20 * time.Millisecond)
	epoch++
	svc.Shutdown()
	if !written(second, stat(t, f)) {
		t.Error("a structure change did not make the shutdown write")
	}
}

func TestShutdownBudget(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	svc := Register(f.App, nil)
	svc.Start()
	<-svc.bgDone
	before := readIndex(t, f)
	f.Upload("", "too-late.txt", "x", uploads.Suffix)

	svc.Budget = time.Nanosecond
	start := time.Now()
	svc.Shutdown() // must neither fail nor hang
	if time.Since(start) > 2*time.Second {
		t.Errorf("a one-nanosecond budget took %s", time.Since(start))
	}
	if got := readIndex(t, f); got != before {
		t.Error("an index written over budget replaced the previous one")
	}

	// A budget that runs out while the file is open keeps the previous file as well.
	svc.Budget = time.Minute
	t.Cleanup(func() { testHook = nil })
	ctxCancel := make(chan struct{})
	testHook = func(string) error {
		close(ctxCancel)
		time.Sleep(10 * time.Millisecond)
		return context.DeadlineExceeded
	}
	svc.Shutdown()
	<-ctxCancel
	if got := readIndex(t, f); got != before {
		t.Error("a write that failed halfway replaced the previous index")
	}
	testHook = nil
	svc.Shutdown()
	if !strings.Contains(readIndex(t, f), "too-late.txt") {
		t.Error("the next shutdown did not write")
	}
}

func TestOtherCommandsWriteNothingAtExit(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	Register(f.App, nil) // registered, but never started: seed-drive, superuser upsert and friends end here
	if err := f.App.OnTerminate().Trigger(&core.TerminateEvent{App: f.App}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(indexPath(f, f.Workspace.Id)); !os.IsNotExist(err) {
		t.Errorf("a command that is not the server wrote an index: %v", err)
	}
}

func TestNightlyJob(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	Register(f.App, nil)
	var job interface {
		Expression() string
		Run()
	}
	for _, j := range f.App.Cron().Jobs() {
		if j.Id() == "drift_index" {
			job = j
		}
	}
	if job == nil {
		t.Fatal("the nightly job is not registered")
	}
	if job.Expression() != NightlySchedule {
		t.Errorf("schedule %q, want %q", job.Expression(), NightlySchedule)
	}
	// Not between 03:15 and 04:00, where the trash purge, blob GC, retention, job prune and upload sweep run.
	var min, hour int
	if _, err := fmtSscan(job.Expression(), &min, &hour); err != nil {
		t.Fatal(err)
	}
	if at := hour*60 + min; at >= 3*60+15 && at <= 4*60 {
		t.Errorf("the nightly index at %02d:%02d collides with the other nightly jobs", hour, min)
	}
	for _, j := range f.App.Cron().Jobs() {
		if j.Id() != "drift_index" && j.Expression() == job.Expression() {
			t.Errorf("job %s runs at the same time", j.Id())
		}
	}

	job.Run() // the nightly run rewrites even when nothing changed
	first := stat(t, f)
	time.Sleep(20 * time.Millisecond)
	job.Run()
	if !written(first, stat(t, f)) {
		t.Error("the nightly run did not rewrite an unchanged index")
	}
}

func TestStartWritesWhatIsMissing(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	svc := Register(f.App, nil)
	svc.Start()
	<-svc.bgDone
	if !strings.Contains(readIndex(t, f), "2024.txt") {
		t.Error("the start-up write did not create the index")
	}
	if _, err := os.Stat(indexPath(f, f.Workspace.Id)[:len(indexPath(f, f.Workspace.Id))-len(f.Workspace.Id+".tsv")] + ReadmeName); err != nil {
		t.Errorf("README.txt not written: %v", err)
	}
	first := stat(t, f)
	time.Sleep(20 * time.Millisecond)
	svc2 := Register(f.App, nil)
	svc2.Start()
	<-svc2.bgDone
	if written(first, stat(t, f)) {
		t.Error("a start with a current index rewrote it")
	}
}
