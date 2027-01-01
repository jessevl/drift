// @file matching.go
// @description Whose a newly found face is: match compares the unassigned faces of one photo with the centres of the workspace's people. A face is added to a named person when it is close to them, clearly closer than to anybody else (the suggested, unnamed people count too, so a daughter nobody named yet is not taken for her mother), and that person is not in the photo already. One that only may be them is asked about in the review queue.
// Used by: scan.go (a photo's new faces), cluster.go (offerToPeople).
package faces

import (
	"cmp"
	"slices"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// centre is the direction of a person's embedding sum.
type centre struct {
	id    string
	dir   Embedding
	named bool // named and visible: the others only compete
}

// centresOf are the centres of the workspace's people: the named ones faces are added to, and everyone who may be
// whom a face shows instead. The faces filed as "not a face" are nobody.
func centresOf(app core.App, workspace string) ([]centre, error) {
	var rows []struct {
		ID     string `db:"id"`
		Centre []byte `db:"centre"`
		Named  bool   `db:"named"`
	}
	if err := app.DB().NewQuery(`SELECT id, centre, (nameKey != '' AND hidden = 0) AS named FROM people
		WHERE workspace = {:ws} AND (nameKey != '' OR (hidden = 0 AND faceCount >= {:min}))`).
		Bind(dbx.Params{"ws": workspace, "min": MinSuggested}).All(&rows); err != nil {
		return nil, err
	}
	out := make([]centre, 0, len(rows))
	for _, r := range rows {
		c := DecodeCentre(r.Centre)
		if dir, ok := c.Unit(); ok {
			out = append(out, centre{r.ID, dir, r.Named})
		}
	}
	return out, nil
}

// peopleInPhoto are the people who have a face in the photo.
func peopleInPhoto(app core.App, workspace, item string) (map[string]bool, error) {
	var ids []string
	if err := app.DB().NewQuery(`SELECT person FROM faces WHERE item = {:item} AND workspace = {:ws} AND person != ''`).
		Bind(dbx.Params{"item": item, "ws": workspace}).Column(&ids); err != nil {
		return nil, err
	}
	out := map[string]bool{}
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

// candidate is a face to find the person of.
type candidate struct {
	emb    Embedding
	usable bool // it has an embedding
	clear  bool // large and sharp enough to decide without asking
	// rejected are the people this face is known not to be.
	rejected map[string]bool
}

// answer is what match found: the person to add the face to, or the one to ask about, or neither.
type answer struct {
	person string
	ask    string
	sim    float32
}

// match finds the people of one photo's faces. taken are those already in the photo; it grows with the answers.
func match(centres []centre, faces []candidate, taken map[string]bool) []answer {
	out := make([]answer, len(faces))
	rivals := make([]float32, len(faces))
	order := make([]int, 0, len(faces))
	for i, f := range faces {
		if !f.usable {
			continue
		}
		best, sims := -1, make([]float32, len(centres))
		for n := range centres {
			sims[n] = Cosine(&centres[n].dir, &f.emb)
			if centres[n].named && !f.rejected[centres[n].id] && (best < 0 || sims[n] > sims[best]) {
				best = n
			}
		}
		if best < 0 {
			continue
		}
		rivals[i] = -1
		for n := range centres {
			if n != best && !f.rejected[centres[n].id] {
				rivals[i] = max(rivals[i], sims[n])
			}
		}
		out[i] = answer{ask: centres[best].id, sim: sims[best]}
		order = append(order, i)
	}
	// The best match of the photo first: of two faces that look like one person, she is the closer one.
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(out[b].sim, out[a].sim) })
	for _, i := range order {
		a := &out[i]
		lead := a.sim - rivals[i]
		switch {
		case taken[a.ask] || a.sim < ReviewThreshold || lead < -AssignMargin:
			a.ask = ""
		case a.sim >= AssignThreshold && lead >= AssignMargin && faces[i].clear:
			a.person, a.ask = a.ask, ""
			taken[a.person] = true
		}
	}
	return out
}
