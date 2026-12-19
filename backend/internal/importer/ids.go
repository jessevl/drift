// @file ids.go
// @description Record ids for an import: Planneer's ids are kept where they are valid and free; every other id is derived from a seed, so the same source gives the same ids.
// Used by: plan.go, run.go.
package importer

import (
	"crypto/sha256"
	"fmt"
	"regexp"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

var validID = regexp.MustCompile(`^[a-z0-9]{15}$`)

const idAlphabet = "abcdefghijklmnopqrstuvwxyz0123456789"

// derivedID is a 15-character id computed from the seed and the attempt number.
func derivedID(seed string, attempt int) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s#%d", seed, attempt)))
	out := make([]byte, 15)
	for i := range out {
		out[i] = idAlphabet[int(sum[i])%len(idAlphabet)]
	}
	return string(out)
}

// idSpace hands out ids for one table and remembers what it gave, so two records of one import never share an id.
type idSpace struct {
	app   core.App
	table string
	used  map[string]bool
}

func newIDSpace(app core.App, table string) *idSpace {
	return &idSpace{app: app, table: table, used: map[string]bool{}}
}

func (s *idSpace) free(id string) (bool, error) {
	if s.used[id] {
		return false, nil
	}
	var taken int
	if err := s.app.DB().NewQuery("SELECT COUNT(*) FROM " + s.table + " WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&taken); err != nil {
		return false, fmt.Errorf("check id %s: %w", id, err)
	}
	return taken == 0, nil
}

// keep returns the source id when it can be used as it is; changed says whether a derived id was used instead.
func (s *idSpace) keep(want string) (id string, changed bool, err error) {
	if validID.MatchString(want) {
		ok, err := s.free(want)
		if err != nil {
			return "", false, err
		}
		if ok {
			s.used[want] = true
			return want, false, nil
		}
	}
	id, err = s.derive(want)
	return id, true, err
}

// derive returns an unused id computed from the seed.
func (s *idSpace) derive(seed string) (string, error) {
	for attempt := 0; ; attempt++ {
		id := derivedID(seed, attempt)
		ok, err := s.free(id)
		if err != nil {
			return "", err
		}
		if ok {
			s.used[id] = true
			return id, nil
		}
	}
}
