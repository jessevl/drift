// @file person.go
// @description `person:Ana` in a search query: the term is taken out of the words and narrows the items to photos with a face of the person with that name (People; matched ignoring case). `person:"Ana Maria"` quotes a name with spaces.
// Used by: search.go (handle, newFilter).
package search

import (
	"regexp"
	"strings"
)

var personTerm = regexp.MustCompile(`(?i)(^|\s)person:(?:"([^"]+)"|(\S+))`)

// splitPerson takes the first person: term out of the query and returns the rest and the name.
func splitPerson(q string) (string, string) {
	m := personTerm.FindStringSubmatchIndex(q)
	if m == nil {
		return q, ""
	}
	name := ""
	if m[4] >= 0 {
		name = q[m[4]:m[5]]
	} else {
		name = q[m[6]:m[7]]
	}
	rest := strings.Join(strings.Fields(q[:m[0]]+" "+q[m[1]:]), " ")
	return rest, strings.TrimSpace(name)
}

func personKey(name string) string { return strings.ToLower(strings.TrimSpace(name)) }

// narrowed reports whether something limits the items in a way tasks cannot satisfy (tasks are then not searched).
func (p Params) narrowed() bool { return p.Filters.Active() || p.Person != "" }

// personCondition keeps the photos of the person named by {:personKey} (idx_people_name, then idx_faces_person).
const personCondition = `i.id IN (SELECT f.item FROM people p JOIN faces f ON f.workspace = p.workspace AND f.person = p.id
	WHERE p.workspace = {:ws} AND p.nameKey = {:personKey} AND p.nameKey != '')`
