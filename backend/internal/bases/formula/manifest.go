// @file manifest.go
// @description The shape of the function manifest (shared/formula-functions.json, generated into manifest_generated.go): each function's name, aliases, arguments and result type rule. The registry test checks that the function library and the manifest list the same names, and the type inference reads the result rules.
// Used by: the type inference, the registry test.
package formula

import "strings"

// ArgSpec is one argument of a function: its name, its type (any, number, text, boolean, date, list, lambda, name),
// and whether it may be left out or repeated.
type ArgSpec struct {
	Name     string
	Type     string
	Optional bool
	Rest     bool
}

// Spec is one function of the manifest.
type Spec struct {
	Name      string
	Aliases   []string
	Category  string
	Args      []ArgSpec
	Result    string
	Signature string
}

// specByName maps every lower-cased name and alias to its spec.
var specByName = func() map[string]*Spec {
	out := map[string]*Spec{}
	for i := range Manifest {
		s := &Manifest[i]
		out[strings.ToLower(s.Name)] = s
		for _, a := range s.Aliases {
			out[strings.ToLower(a)] = s
		}
	}
	return out
}()
