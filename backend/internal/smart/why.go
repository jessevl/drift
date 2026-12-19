// @file why.go
// @description The short reason a row matches ("tagged tax", "starred"): derived from the document, never from a second query.
// Used by: the engine when it builds result rows.
package smart

// whyFields are the rules worth naming, in the order they are preferred. Rules that every row shares by construction
// (kind, location) say little about why this row is here.
var whyFields = []string{"tag", "person", "starred", "opened"}

// Why returns the reason a row is in the results, or "" when no top-level rule
// of an `all` group says something useful. Only top-level rules are named: inside an `any` group a row may match
// through a different branch than the one that would be named.
func Why(d Doc, n Names) string {
	if d.Root.Op != "all" {
		return ""
	}
	for _, field := range whyFields {
		for _, node := range d.Root.Rules {
			if node.Rule == nil || node.Rule.Field != field {
				continue
			}
			f, o, _, err := node.Rule.Resolve()
			if err != nil {
				continue
			}
			if !AppliesTo(f, o, "file") && !AppliesTo(f, o, "page") {
				continue
			}
			if p := RulePhrase(*node.Rule, n); p != "" {
				return p
			}
		}
	}
	return ""
}
