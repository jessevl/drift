// @file cluster.go
// @description The `faces-cluster` job: when a scan ends, two minutes after an upload brings new faces, after 500 new faces in a long scan, at start and once a night, it sorts every face of a workspace into people again (grouping.go), gives the groups to the named people, the suggested people or new suggested people, rebuilds every person's embedding sum, and asks about the faces that are left. And the `faces-learn` job (offerToPeople alone, a few seconds after an answer).
// Used by: service.go (the job handler).
//
// Only the user's answers are fixed: faces confirmed by a person (assignedBy "user") never move, a face never joins
// a person it was rejected from, and faces the user merged into one unnamed group stay together. What the machine
// decided before is decided again every time, so a wrong match is taken back once there is evidence against it. A face
// leaves a named person only with such evidence; one that merely does not fit the rest well stays.
package faces

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

const (
	// StayThreshold is the average similarity with the rest of a named person from which faces that were under that
	// name stay there, though they did not join on their own: someone as a baby and at school.
	StayThreshold = 0.2
	// moveBatch is how many faces change person in one transaction, so other writes get a turn in between.
	moveBatch = 200
)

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
// waits to see. Far cheaper than the grouping: one pass over the unassigned faces against the centres, no pairs.
func (s *Service) runLearn(_ context.Context, job jobs.Job) error {
	set, err := LoadSettings(s.App, job.Target)
	if err != nil || !set.Enabled || set.Purging {
		return err
	}
	s.groupMu.Lock()
	defer s.groupMu.Unlock()
	if err := s.offerToPeople(job.Target); err != nil {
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
	started := time.Now()
	people, err := peopleKinds(s.App, workspace)
	if err != nil {
		return err
	}
	var all []faceRow
	if err := s.App.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE workspace = {:ws} AND manual = 0 ORDER BY id").Bind(dbx.Params{"ws": workspace}).All(&all); err != nil {
		return err
	}
	rows, in := make([]faceRow, 0, len(all)), make([]groupFace, 0, len(all))
	for _, f := range all {
		e, ok := f.embedding()
		if !ok || (f.Person != "" && people[f.Person] == hiddenPerson) {
			continue // a hidden person's face stays where it is
		}
		g := groupFace{emb: e, photo: f.Item, link: f.Quality >= MinQuality, rejected: f.rejectedSet()}
		if f.AssignedBy == ByUser {
			g.owner = f.Person
		}
		rows, in = append(rows, f), append(in, g)
	}
	groups, err := groupFaces(ctx, in)
	if err != nil {
		return err
	}
	if err := s.applyGroups(ctx, workspace, rows, groups, people); err != nil {
		return err
	}
	if err := s.App.RunInTransaction(func(tx core.App) error { return rebuildCentres(tx, workspace) }); err != nil {
		return err
	}
	if err := s.offerToPeople(workspace); err != nil {
		return err
	}
	s.grouped.Store(int64(time.Since(started)))
	s.changed(workspace)
	s.peopleChanged(workspace)
	return nil
}

// personKind is what a group may do with a person.
type personKind int

const (
	suggestedPerson personKind = iota + 1 // an unnamed, visible group
	namedPerson
	hiddenPerson
)

func peopleKinds(app core.App, workspace string) (map[string]personKind, error) {
	var people []struct {
		ID      string `db:"id"`
		NameKey string `db:"nameKey"`
		Hidden  bool   `db:"hidden"`
	}
	if err := app.DB().NewQuery(`SELECT id, nameKey, hidden FROM people WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": workspace}).All(&people); err != nil {
		return nil, err
	}
	out := map[string]personKind{}
	for _, p := range people {
		switch {
		case p.Hidden:
			out[p.ID] = hiddenPerson
		case p.NameKey != "":
			out[p.ID] = namedPerson
		default:
			out[p.ID] = suggestedPerson
		}
	}
	return out, nil
}

// claim is how strongly a group is somebody already: how many of its faces are that person's. Faces the machine added
// to a named person on its own count less than those the name was given to.
type claim struct {
	group  int
	person string
	given  int
	added  int
}

func claimsOf(rows []faceRow, groups []*faceGroup, kind personKind, people map[string]personKind) []claim {
	var out []claim
	for n, g := range groups {
		if g.owner != "" {
			continue
		}
		by := map[string]*claim{}
		for _, i := range g.faces {
			p := rows[i].Person
			if p == "" || people[p] != kind {
				continue
			}
			if by[p] == nil {
				by[p] = &claim{group: n, person: p}
			}
			if rows[i].AssignedBy == ByAuto {
				by[p].added++
			} else {
				by[p].given++
			}
		}
		for _, c := range by {
			out = append(out, *c)
		}
	}
	slices.SortFunc(out, func(x, y claim) int {
		return cmp.Or(cmp.Compare(y.given, x.given), cmp.Compare(y.added, x.added), cmp.Compare(x.group, y.group), cmp.Compare(x.person, y.person))
	})
	return out
}

// newPerson stands for a suggested person that does not exist yet, in the plan of a run.
const newPerson = "+"

// planGroups decides whose each group is: "" for nobody, newPerson for a new suggested person. A person gets one
// group, the one that holds most of them; other groups with that person's faces follow only when nothing speaks against it.
func planGroups(rows []faceRow, groups []*faceGroup, people map[string]personKind) []string {
	plan := make([]string, len(groups))
	settled := make([]bool, len(groups))
	main := map[string]*faceGroup{}
	give := func(n int, person string) {
		plan[n], settled[n] = person, true
		if main[person] == nil {
			main[person] = groups[n]
		}
	}
	for n, g := range groups {
		if g.owner != "" {
			give(n, g.owner)
		}
	}
	named := claimsOf(rows, groups, namedPerson, people)
	for _, c := range named {
		if !settled[c.group] && main[c.person] == nil && !groups[c.group].isNot(c.person) {
			give(c.group, c.person)
		}
	}
	for _, c := range named {
		g, rest := groups[c.group], main[c.person]
		if settled[c.group] || rest == nil || 2*(c.given+c.added) <= len(g.faces) || g.isNot(c.person) || g.together(rest) {
			continue
		}
		least := StayThreshold
		if c.given == 0 {
			least = JoinThreshold
		}
		if g.likeness(rest) < least {
			continue
		}
		plan[c.group], settled[c.group] = c.person, true
		rest.absorb(g)
	}
	for _, c := range claimsOf(rows, groups, suggestedPerson, people) {
		if !settled[c.group] && main[c.person] == nil && len(groups[c.group].faces) >= MinSuggested {
			give(c.group, c.person)
		}
	}
	for n := range groups {
		if !settled[n] && len(groups[n].faces) >= MinSuggested {
			plan[n] = newPerson
		}
	}
	return plan
}

// applyGroups moves the faces whose person changed. The grouping takes a while, so each face is read again first: one
// that a person answered about in the meantime keeps that answer.
func (s *Service) applyGroups(ctx context.Context, workspace string, rows []faceRow, groups []*faceGroup, people map[string]personKind) error {
	type move struct {
		face  int
		group int
	}
	// planGroups adds the faces that stay to the group they stay with; the lists of who is in which group are older.
	members := make([][]int, len(groups))
	for n, g := range groups {
		members[n] = slices.Clone(g.faces)
	}
	plan := planGroups(rows, groups, people)
	var moves []move
	for n, faces := range members {
		for _, i := range faces {
			f := rows[i]
			want := plan[n]
			if f.AssignedBy == ByUser {
				continue
			}
			if f.rejectedSet()[want] {
				want = ""
			}
			if want != f.Person {
				moves = append(moves, move{i, n})
			}
		}
	}
	made := map[int]string{}
	for len(moves) > 0 {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		batch := moves[:min(moveBatch, len(moves))]
		moves = moves[len(batch):]
		err := s.App.RunInTransaction(func(tx core.App) error {
			for _, m := range batch {
				was := rows[m.face]
				f, err := getFace(tx, workspace, was.ID)
				if errors.Is(err, errNotFound) {
					continue
				}
				if err != nil {
					return err
				}
				if f.Person != was.Person || f.AssignedBy != was.AssignedBy || f.Rejected != was.Rejected {
					continue
				}
				want := plan[m.group]
				if f.rejectedSet()[want] {
					want = ""
				}
				if want == newPerson {
					if made[m.group] == "" {
						if made[m.group], err = createPerson(tx, workspace, "", s.Now()); err != nil {
							return err
						}
					}
					want = made[m.group]
				}
				by := ByCluster
				if want != "" {
					p, err := getPerson(tx, workspace, want)
					if errors.Is(err, errNotFound) || (err == nil && p.Hidden) {
						continue // removed or hidden in the meantime
					}
					if err != nil {
						return err
					}
					if p.Name != "" {
						by = ByAuto
					}
				}
				if err := assign(tx, f, want, by); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// offerToPeople compares the unassigned faces with the people: a face that is clearly a named person is added to them,
// one that may be joins the review queue, and a question that no longer makes sense leaves it.
func (s *Service) offerToPeople(workspace string) error {
	centres, err := centresOf(s.App, workspace)
	if err != nil {
		return err
	}
	var loose []faceRow
	if err := s.App.DB().NewQuery("SELECT " + faceColumns + " FROM faces WHERE workspace = {:ws} AND person = '' AND manual = 0 ORDER BY item, id").
		Bind(dbx.Params{"ws": workspace}).All(&loose); err != nil {
		return err
	}
	return s.App.RunInTransaction(func(tx core.App) error {
		for len(loose) > 0 {
			n := 1
			for n < len(loose) && loose[n].Item == loose[0].Item {
				n++
			}
			if err := offerPhoto(tx, centres, loose[:n]); err != nil {
				return err
			}
			loose = loose[n:]
		}
		return nil
	})
}

// offerPhoto offers the unassigned faces of one photo.
func offerPhoto(tx core.App, centres []centre, loose []faceRow) error {
	taken, err := peopleInPhoto(tx, loose[0].Workspace, loose[0].Item)
	if err != nil {
		return err
	}
	in := make([]candidate, len(loose))
	for i, f := range loose {
		e, ok := f.embedding()
		in[i] = candidate{emb: e, usable: ok, clear: f.Quality >= MinQuality, rejected: f.rejectedSet()}
	}
	for i, a := range match(centres, in, taken) {
		f := loose[i]
		switch {
		case a.person != "":
			if err := assign(tx, f, a.person, ByAuto); err != nil {
				return err
			}
		case a.ask != f.Suggested:
			score := float64(a.sim)
			if a.ask == "" {
				score = 0
			}
			if _, err := tx.DB().NewQuery(`UPDATE faces SET suggested = {:p}, suggestScore = {:s} WHERE id = {:id}`).
				Bind(dbx.Params{"p": a.ask, "s": score, "id": f.ID}).Execute(); err != nil {
				return err
			}
		}
	}
	return nil
}

// rebuildCentres recomputes each person's embedding sum from its faces, without those the machine added to a named
// person: a wrong one would pull the centre toward somebody else, and more wrong ones would follow. The sums change by
// delta during the day; a photo purged with its faces (items.deleteWhere) leaves its embedding in the sum until this
// run. Face counts are counters and are never recomputed here.
func rebuildCentres(tx core.App, workspace string) error {
	var rows []struct {
		Person    string `db:"person"`
		Embedding []byte `db:"embedding"`
	}
	if err := tx.DB().NewQuery(`SELECT person, embedding FROM faces WHERE workspace = {:ws} AND person != '' AND assignedBy != {:auto}`).
		Bind(dbx.Params{"ws": workspace, "auto": ByAuto}).All(&rows); err != nil {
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
