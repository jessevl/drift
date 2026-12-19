// @file extsort.go
// @description External merge sort of index rows: sorted runs are spilled to temporary files, so a workspace of millions of files is sorted without holding it in memory.
// Used by: write.go.
package index

import (
	"bufio"
	"container/heap"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
)

// sorter collects row lines and hands them back sorted (state, path). Up to limit bytes stay in memory; beyond that
// sorted runs go to files in dir.
type sorter struct {
	dir   string
	limit int
	lines []string
	size  int
	runs  []string
}

func newSorter(dir string, limit int) *sorter { return &sorter{dir: dir, limit: limit} }

func (s *sorter) add(line string) error {
	s.lines = append(s.lines, line)
	if s.size += len(line) + 16; s.size >= s.limit {
		return s.spill()
	}
	return nil
}

func (s *sorter) sortLines() {
	sort.Slice(s.lines, func(i, j int) bool { return lineLess(s.lines[i], s.lines[j]) })
}

func (s *sorter) spill() error {
	if len(s.lines) == 0 {
		return nil
	}
	s.sortLines()
	f, err := os.CreateTemp(s.dir, "index-run-*")
	if err != nil {
		return fmt.Errorf("index sort run: %w", err)
	}
	s.runs = append(s.runs, f.Name())
	w := bufio.NewWriterSize(f, 1<<20)
	for _, l := range s.lines {
		w.WriteString(l)
		w.WriteByte('\n')
	}
	err = w.Flush()
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	s.lines, s.size = s.lines[:0], 0
	if err != nil {
		return fmt.Errorf("index sort run: %w", err)
	}
	return nil
}

// each calls fn with every line in order. The sorter is spent afterwards.
func (s *sorter) each(fn func(line string) error) error {
	if len(s.runs) == 0 {
		s.sortLines()
		for _, l := range s.lines {
			if err := fn(l); err != nil {
				return err
			}
		}
		return nil
	}
	if err := s.spill(); err != nil {
		return err
	}
	h := &runHeap{}
	defer func() {
		for _, r := range *h {
			r.f.Close()
		}
	}()
	for _, name := range s.runs {
		f, err := os.Open(name)
		if err != nil {
			return err
		}
		r := &run{f: f, r: bufio.NewReaderSize(f, 1<<20)}
		ok, err := r.next()
		if err != nil {
			f.Close()
			return err
		}
		if ok {
			*h = append(*h, r)
		} else {
			f.Close()
		}
	}
	heap.Init(h)
	for h.Len() > 0 {
		top := (*h)[0]
		if err := fn(top.head); err != nil {
			return err
		}
		ok, err := top.next()
		if err != nil {
			return err
		}
		if ok {
			heap.Fix(h, 0)
		} else {
			top.f.Close()
			heap.Pop(h)
		}
	}
	return nil
}

// close removes the run files.
func (s *sorter) close() {
	for _, n := range s.runs {
		os.Remove(n)
	}
	s.runs, s.lines = nil, nil
}

type run struct {
	f    *os.File
	r    *bufio.Reader
	head string
}

func (r *run) next() (bool, error) {
	l, err := r.r.ReadString('\n')
	if err == io.EOF && l == "" {
		return false, nil
	}
	if err != nil && err != io.EOF {
		return false, err
	}
	r.head = strings.TrimSuffix(l, "\n")
	return true, nil
}

type runHeap []*run

func (h runHeap) Len() int           { return len(h) }
func (h runHeap) Less(i, j int) bool { return lineLess(h[i].head, h[j].head) }
func (h runHeap) Swap(i, j int)      { h[i], h[j] = h[j], h[i] }
func (h *runHeap) Push(x any)        { *h = append(*h, x.(*run)) }
func (h *runHeap) Pop() any {
	old := *h
	n := len(old)
	x := old[n-1]
	*h = old[:n-1]
	return x
}
