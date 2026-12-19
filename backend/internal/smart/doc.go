// @file doc.go
// @description The rule document of a smart folder (`.dsmart`) and its field catalog types: a saved question, never results.
// Used by: validate.go, sentence.go, the item hooks (internal/items) and the evaluation engine (internal/smart/engine).
//
// This package is a leaf on purpose: the item hooks import it to validate the document and write the excerpt, so it
// must not import internal/items. The engine that turns a document into SQL lives in internal/smart/engine.
package smart

import (
	"bytes"
	"encoding/json"
	"fmt"
)

// Version is the only document version.
const Version = 1

// EmptyDoc is the document of a smart folder that has no rules yet: everything in the workspace, newest first.
const EmptyDoc = `{"version":1,"show":[],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[]},` +
	`"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},` +
	`"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`

// Limits enforced on every document (400 on violation).
const (
	MaxDocBytes    = 20 * 1024
	MaxRules       = 40
	MaxDepth       = 2
	MaxListValues  = 50
	MaxTextRunes   = 200
	MaxDurationNum = 3650
)

// Doc is the rule document stored in items.doc.
type Doc struct {
	Version   int       `json:"version"`
	Show      []string  `json:"show"`
	Scope     Scope     `json:"scope"`
	Root      Group     `json:"root"`
	Display   Display   `json:"display"`
	Placement Placement `json:"placement"`
	// NoItems is set when a stored document showed only tasks (see legacy.go): it matches nothing.
	NoItems bool `json:"-"`
}

// Scope limits where matches live: the whole workspace, or one folder (with or without its subfolders).
type Scope struct {
	Kind    string `json:"kind"`
	Folder  string `json:"folder,omitempty"`
	Subtree bool   `json:"subtree,omitempty"`
}

// Display is how the results are shown; the engine only reads SortBy and SortDir.
type Display struct {
	View    string `json:"view"`
	GroupBy string `json:"groupBy"`
	SortBy  string `json:"sortBy"`
	SortDir string `json:"sortDir"`
}

// Placement holds the defaults for where the smart folder shows up for new viewers.
type Placement struct {
	Sidebar bool   `json:"sidebar"`
	Rail    bool   `json:"rail"`
	Home    bool   `json:"home"`
	Today   bool   `json:"today"`
	Badge   string `json:"badge"`
}

// Group combines rules with all (and) or any (or).
type Group struct {
	Op    string `json:"op"`
	Rules []Node `json:"rules"`
}

// Node is a rule or a nested group; exactly one is set.
type Node struct {
	Rule  *Rule
	Group *Group
}

// Rule is one condition. Value stays raw until a field's operator says how to read it (see ParseValue). Column names
// the field of each base a rule on records reads (matched by name, ignoring case); only fields marked Column take one.
type Rule struct {
	Field  string          `json:"field"`
	Op     string          `json:"op"`
	Value  json.RawMessage `json:"value,omitempty"`
	Column string          `json:"column,omitempty"`
}

// UnmarshalJSON reads a node as a group when it has a "rules" key, otherwise as a rule. Unknown keys are errors:
// a typo must never turn into "match everything".
func (n *Node) UnmarshalJSON(data []byte) error {
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(data, &probe); err != nil {
		return fmt.Errorf("a rule must be an object")
	}
	if _, isGroup := probe["rules"]; isGroup {
		var g Group
		if err := strictDecode(data, &g); err != nil {
			return err
		}
		n.Group = &g
		return nil
	}
	var r Rule
	if err := strictDecode(data, &r); err != nil {
		return err
	}
	n.Rule = &r
	return nil
}

// MarshalJSON writes the rule or the group.
func (n Node) MarshalJSON() ([]byte, error) {
	if n.Group != nil {
		return json.Marshal(n.Group)
	}
	return json.Marshal(n.Rule)
}

func strictDecode(data []byte, into any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		return err
	}
	return nil
}

// OperatorDef describes one operator of a field. Applies narrows the field's kinds when set.
type OperatorDef struct {
	ID      string
	Label   string
	Value   string
	Applies []string
}

// FieldDef describes one rule field of the catalog (generated from shared/smart-fields.json). Column marks the fields
// of records, whose rules name a base field.
type FieldDef struct {
	ID      string
	Label   string
	Applies []string
	Column  bool
	Ops     []OperatorDef
}

// FieldByID returns the catalog entry of a field.
func FieldByID(id string) (FieldDef, bool) {
	for _, f := range Catalog {
		if f.ID == id {
			return f, true
		}
	}
	return FieldDef{}, false
}

// OperatorByID returns the operator of a field.
func (f FieldDef) OperatorByID(id string) (OperatorDef, bool) {
	for _, o := range f.Ops {
		if o.ID == id {
			return o, true
		}
	}
	return OperatorDef{}, false
}

// AppliesTo reports whether a rule with this field and operator can match rows of the shown kind.
func AppliesTo(f FieldDef, o OperatorDef, kind string) bool {
	list := f.Applies
	if o.Applies != nil {
		list = o.Applies
	}
	for _, k := range list {
		if k == kind {
			return true
		}
	}
	return false
}

// Walk calls fn for every rule of the tree, depth first.
func (g Group) Walk(fn func(Rule)) {
	for _, n := range g.Rules {
		if n.Group != nil {
			n.Group.Walk(fn)
		} else if n.Rule != nil {
			fn(*n.Rule)
		}
	}
}
