// @file cluster.go
// @description The `faces-learn` job (offerToNamed alone, a few seconds after an answer) and the `faces-cluster` job: when a scan ends, two minutes after an upload brings new faces, after 500 new faces in a long scan, and once a night, it offers unassigned faces to named people again (people named since the face was found), then groups the rest: a k-nearest-neighbour graph over float16 embeddings at a strict threshold, connected components, and groups of three or more become suggested people. Finally it rebuilds every person's embedding sum from its faces.
// Used by: service.go (the job handler).
//
// The user's answers are constraints: faces confirmed by a person (assignedBy "user") never move, a face never joins
// a person it was rejected from, and faces the user merged into one unnamed group start in the same component. Brute
// force is fine at the sizes a home library reaches (about 50,000 unassigned faces take a couple of minutes on one core).
package faces

import (
	"context"
	"fmt"
	"sort"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// neighbours is k of the kNN graph.
const neighbours = 10

type clusterFace struct {
	faceRow
	emb Embedding
}

func (s *Service) runCluster(ctx context.Context, job jobs.Job) error {
	set, err := LoadSettings(s.App, job.Target)
	if err != nil || !set.Enabled || set.Purging {
		return err
	}
	// This run groups every face found so far, so the count that queues the next run starts again.
	if _, err := s.App.DB().NewQuery(`UPDATE face_settings SET newFaces = 0 WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": job.Target}).Execute(); err != nil {
		return fmt.Errorf("reset new faces of %s: %w", job.Target, err)
	}
	if err := s.Cluster(ctx, job.Target); err != nil {
		return fmt.Errorf("group faces of %s: %w", job.Target, err)
	}
	return nil
}

// runLearn is the `faces-learn` job, queued a few seconds after a face was named, confirmed or merged: it offers the
// unassigned faces to the people again (the named one has a new centre now), which is the part of the grouping a user
// waits to see. Far cheaper than the grouping: one pass over the unassigned faces against the centres, no pairwise graph.
func (s *Service) runLearn(_ context.Context, job jobs.Job) error {
	set, err := LoadSettings(s.App, job.Target)
	if err != nil || !set.Enabled || set.Purging {
		return err
	}
	s.groupMu.Lock()
	defer s.groupMu.Unlock()
	if err := s.offerToNamed(job.Target); err != nil {
		return fmt.Errorf("offer faces of %s: %w", job.Target, err)
	}
	s.changed(job.Target)
	s.peopleChanged(job.Target)
	return nil
}

// Cluster runs the grouping of one workspace.
func (s *Service) Cluster(ctx context.Context, workspace string) error {
	s.groupMu.Lock()
	defer s.groupMu.Unlock()
	if err := s.offerToNamed(workspace); err != nil {
		return err
	}
	var people []struct {
		ID      string `db:"id"`
		NameKey string `db:"nameKey"`
		Hidden  bool   `db:"hidden"`
	}
	if err := s.App.DB().NewQuery(`SELECT id, nameKey, hidden FROM people WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": workspace}).All(&people); err != nil {
		return err
	}
	suggestion := map[string]bool{} // unnamed, visible groups: their machine-made members are regrouped
	for _, p := range people {
		if p.NameKey == "" && !p.Hidden {
			suggestion[p.ID] = true
		}
	}
	var rows []faceRow
	if err := s.App.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE workspace = {:ws} AND manual = 0").Bind(dbx.Params{"ws": workspace}).All(&rows); err != nil {
		return err
	}
	var nodes []clusterFace
	for _, f := range rows {
		if f.Person != "" && !suggestion[f.Person] {
			continue // a named or hidden person's face stays where it is
		}
		e, ok := f.embedding()
		if !ok {
			continue
		}
		if f.Quality < MinQuality && f.AssignedBy != ByUser {
			if f.AssignedBy == ByCluster { // too poor to group: it leaves the group
				nodes = append(nodes, clusterFace{f, e})
			}
			continue
		}
		nodes = append(nodes, clusterFace{f, e})
	}
	uf := newUnionFind(len(nodes))
	// Merges the user made stay merged: faces they put into one group start together.
	first := map[string]int{}
	for i, n := range nodes {
		if n.Person != "" && n.AssignedBy == ByUser {
			if j, ok := first[n.Person]; ok {
				uf.union(i, j)
			} else {
				first[n.Person] = i
			}
		}
	}
	for i := range nodes {
		if i%256 == 0 && ctx.Err() != nil {
			return ctx.Err()
		}
		if nodes[i].Quality < MinQuality {
			continue
		}
		for _, j := range nearest(nodes, i) {
			uf.union(i, j)
		}
	}
	comps := map[int][]int{}
	for i := range nodes {
		r := uf.find(i)
		comps[r] = append(comps[r], i)
	}
	err := s.App.RunInTransaction(func(tx core.App) error {
		for _, members := range comps {
			if err := s.applyComponent(tx, workspace, nodes, members); err != nil {
				return err
			}
		}
		return rebuildCentres(tx, workspace)
	})
	if err != nil {
		return err
	}
	s.changed(workspace)
	s.peopleChanged(workspace)
	return nil
}

// nearest are the up to k faces most similar to node i above the threshold.
func nearest(nodes []clusterFace, i int) []int {
	type hit struct {
		j   int
		sim float32
	}
	var hits []hit
	ei := &nodes[i].emb
	for j := range nodes {
		if j == i || nodes[j].Quality < MinQuality {
			continue
		}
		if sim := Cosine(ei, &nodes[j].emb); sim >= ClusterThreshold {
			hits = append(hits, hit{j, sim})
		}
	}
	sort.Slice(hits, func(a, b int) bool { return hits[a].sim > hits[b].sim })
	out := make([]int, 0, neighbours)
	for k := 0; k < len(hits) && k < neighbours; k++ {
		out = append(out, hits[k].j)
	}
	return out
}

// applyComponent gives the faces of one component their group: the existing group most of them are in, or a new
// one when the component is large enough; too-small components lose their machine-made group.
func (s *Service) applyComponent(tx core.App, workspace string, nodes []clusterFace, members []int) error {
	votes := map[string]int{}
	for _, i := range members {
		if p := nodes[i].Person; p != "" {
			votes[p]++
		}
	}
	target, top := "", 0
	for p, n := range votes {
		if n > top || (n == top && p < target) {
			target, top = p, n
		}
	}
	if len(members) < MinSuggested && (target == "" || votes[target] == 0) {
		target = ""
	}
	if target == "" && len(members) >= MinSuggested {
		id, err := createPerson(tx, workspace, "", s.Now())
		if err != nil {
			return err
		}
		target = id
	}
	for _, i := range members {
		f := nodes[i].faceRow
		if f.AssignedBy == ByUser {
			continue
		}
		want := target
		if len(members) < MinSuggested || f.Quality < MinQuality || f.rejectedSet()[want] {
			want = ""
		}
		if want == f.Person {
			continue
		}
		by := ByCluster
		if err := assign(tx, f, want, by); err != nil {
			return err
		}
	}
	return nil
}

// offerToNamed compares unassigned faces with the named people (some were named after the face was found).
func (s *Service) offerToNamed(workspace string) error {
	centres, err := namedCentres(s.App, workspace)
	if err != nil || len(centres) == 0 {
		return err
	}
	var rows []faceRow
	if err := s.App.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE workspace = {:ws} AND person = '' AND manual = 0").
		Bind(dbx.Params{"ws": workspace}).All(&rows); err != nil {
		return err
	}
	return s.App.RunInTransaction(func(tx core.App) error {
		for _, f := range rows {
			e, ok := f.embedding()
			if !ok {
				continue
			}
			id, sim := best(centres, &e, f.rejectedSet())
			switch {
			case id == "":
			case sim >= AssignThreshold && f.Quality >= MinQuality:
				if err := assign(tx, f, id, ByAuto); err != nil {
					return err
				}
			case sim >= ReviewThreshold && f.Suggested != id:
				if _, err := tx.DB().NewQuery(`UPDATE faces SET suggested = {:p}, suggestScore = {:s} WHERE id = {:id}`).
					Bind(dbx.Params{"p": id, "s": sim, "id": f.ID}).Execute(); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// rebuildCentres recomputes each person's embedding sum from its faces. The sums change by delta during the day;
// a photo purged with its faces (items.deleteWhere) leaves its embedding in the sum until this run. Face counts are
// counters and are never recomputed here.
func rebuildCentres(tx core.App, workspace string) error {
	var rows []struct {
		Person    string `db:"person"`
		Embedding []byte `db:"embedding"`
	}
	if err := tx.DB().NewQuery(`SELECT person, embedding FROM faces WHERE workspace = {:ws} AND person != ''`).Bind(dbx.Params{"ws": workspace}).All(&rows); err != nil {
		return err
	}
	sums := map[string]*Centre{}
	for _, r := range rows {
		e, ok := DecodeEmbedding(r.Embedding)
		if !ok {
			continue
		}
		c := sums[r.Person]
		if c == nil {
			c = &Centre{}
			sums[r.Person] = c
		}
		c.Add(&e, 1)
	}
	var ids []string
	if err := tx.DB().NewQuery(`SELECT id FROM people WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": workspace}).Column(&ids); err != nil {
		return err
	}
	for _, id := range ids {
		c := sums[id]
		if c == nil {
			c = &Centre{}
		}
		if _, err := tx.DB().NewQuery(`UPDATE people SET centre = {:c} WHERE id = {:id}`).Bind(dbx.Params{"c": c.Encode(), "id": id}).Execute(); err != nil {
			return err
		}
	}
	return nil
}

type unionFind struct{ parent []int }

func newUnionFind(n int) *unionFind {
	p := make([]int, n)
	for i := range p {
		p[i] = i
	}
	return &unionFind{p}
}

func (u *unionFind) find(i int) int {
	for u.parent[i] != i {
		u.parent[i] = u.parent[u.parent[i]]
		i = u.parent[i]
	}
	return i
}

func (u *unionFind) union(a, b int) {
	ra, rb := u.find(a), u.find(b)
	if ra != rb {
		if ra < rb {
			u.parent[rb] = ra
		} else {
			u.parent[ra] = rb
		}
	}
}
