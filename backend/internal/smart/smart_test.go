// @file smart_test.go
// @description Tests the rule document: validation (closed enums, unknown fields and operators rejected, the limits), value shapes, and the rule sentence against the fixtures shared with the TypeScript mirror (shared/smart-sentences.json).
package smart

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestSentenceFixtures(t *testing.T) {
	raw, err := os.ReadFile("../../../shared/smart-sentences.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name  string          `json:"name"`
		Doc   json.RawMessage `json:"doc"`
		Names struct {
			Folders map[string]string `json:"folders"`
			Users   map[string]string `json:"users"`
		} `json:"names"`
		Sentence string `json:"sentence"`
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) < 20 {
		t.Fatalf("only %d fixtures", len(cases))
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			doc, err := Parse(c.Doc)
			if err != nil {
				t.Fatalf("fixture is not a valid document: %v", err)
			}
			names := Names{
				Folder: func(id string) string { return c.Names.Folders[id] },
				User:   func(id string) string { return c.Names.Users[id] },
			}
			if got := Sentence(doc, names); got != c.Sentence {
				t.Errorf("got  %q\nwant %q", got, c.Sentence)
			}
		})
	}
}

func docWith(root string) string {
	return `{"version":1,"show":["page"],"scope":{"kind":"workspace"},"root":` + root + `,"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"asc"},` +
		`"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
}

func TestValidation(t *testing.T) {
	good := docWith(`{"op":"all","rules":[{"field":"modified","op":"is_today"},{"op":"any","rules":[{"field":"starred","op":"is","value":true}]}]}`)
	if _, err := Parse([]byte(good)); err != nil {
		t.Fatalf("good document rejected: %v", err)
	}
	if _, err := Parse([]byte(EmptyDoc)); err != nil {
		t.Fatalf("empty document rejected: %v", err)
	}

	bad := map[string]string{
		"unknown field":          docWith(`{"op":"all","rules":[{"field":"modifiedd","op":"is_today"}]}`),
		"unknown operator":       docWith(`{"op":"all","rules":[{"field":"modified","op":"is_tomorrow"}]}`),
		"operator of another":    docWith(`{"op":"all","rules":[{"field":"starred","op":"is_today"}]}`),
		"unknown key in a rule":  docWith(`{"op":"all","rules":[{"field":"modified","op":"is_today","vlaue":1}]}`),
		"unknown key in a group": docWith(`{"op":"all","rulez":[],"rules":[]}`),
		"bad group op":           docWith(`{"op":"some","rules":[]}`),
		"missing value":          docWith(`{"op":"all","rules":[{"field":"starred","op":"is"}]}`),
		"value on valueless op":  docWith(`{"op":"all","rules":[{"field":"modified","op":"is_today","value":"x"}]}`),
		"a task rule":            docWith(`{"op":"all","rules":[{"field":"assignee","op":"is","value":["me"]}]}`),
		"a task status rule":     docWith(`{"op":"all","rules":[{"field":"status","op":"is","value":"open"}]}`),
		"a due date rule":        docWith(`{"op":"all","rules":[{"field":"due","op":"is_today"}]}`),
		"the task kind":          strings.Replace(good, `"show":["page"]`, `"show":["task"]`, 1),
		"the due sort":           strings.Replace(good, `"sortBy":"modified"`, `"sortBy":"due"`, 1),
		"the due grouping":       strings.Replace(good, `"groupBy":"none"`, `"groupBy":"due"`, 1),
		"bad duration unit":      docWith(`{"op":"all","rules":[{"field":"modified","op":"in_next","value":{"n":3,"unit":"years"}}]}`),
		"zero duration":          docWith(`{"op":"all","rules":[{"field":"modified","op":"in_next","value":{"n":0,"unit":"days"}}]}`),
		"bad date":               docWith(`{"op":"all","rules":[{"field":"modified","op":"on","value":{"date":"2026-13-40"}}]}`),
		"range out of order":     docWith(`{"op":"all","rules":[{"field":"modified","op":"between","value":{"from":"2026-02-01","to":"2026-01-01"}}]}`),
		"unknown kind value":     docWith(`{"op":"all","rules":[{"field":"kind","op":"is","value":["spreadsheet9"]}]}`),
		"empty list":             docWith(`{"op":"all","rules":[{"field":"tag","op":"has_any","value":[]}]}`),
		"too deep":               docWith(`{"op":"all","rules":[{"op":"any","rules":[{"op":"all","rules":[{"field":"modified","op":"is_today"}]}]}]}`),
		"too long text":          docWith(`{"op":"all","rules":[{"field":"name","op":"contains","value":"` + strings.Repeat("x", 201) + `"}]}`),
		"negative size":          docWith(`{"op":"all","rules":[{"field":"size","op":"greater_than","value":-1}]}`),
		"place without folder":   docWith(`{"op":"all","rules":[{"field":"location","op":"in","value":{"subtree":true}}]}`),
		"not an object":          docWith(`{"op":"all","rules":["modified"]}`),
		"version":                strings.Replace(good, `"version":1`, `"version":2`, 1),
		"unknown show":           strings.Replace(good, `"show":["page"]`, `"show":["page","email"]`, 1),
		"duplicate show":         strings.Replace(good, `"show":["page"]`, `"show":["page","page"]`, 1),
		"unknown view":           strings.Replace(good, `"view":"list"`, `"view":"cloud"`, 1),
		"project grouping":       strings.Replace(good, `"groupBy":"none"`, `"groupBy":"project"`, 1),
		"unknown top key":        strings.Replace(good, `"show"`, `"shwo":[],"show"`, 1),
		"folder scope no id":     strings.Replace(good, `"scope":{"kind":"workspace"}`, `"scope":{"kind":"folder"}`, 1),
		"workspace scope+folder": strings.Replace(good, `"scope":{"kind":"workspace"}`, `"scope":{"kind":"workspace","folder":"abc"}`, 1),
		"bad badge":              strings.Replace(good, `"badge":"quiet"`, `"badge":"loud"`, 1),
		"not json":               `{"version":1,`,
	}
	for name, doc := range bad {
		if _, err := Parse([]byte(doc)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestLimits(t *testing.T) {
	rules := make([]string, 41)
	for i := range rules {
		rules[i] = `{"field":"modified","op":"is_today"}`
	}
	if _, err := Parse([]byte(docWith(`{"op":"all","rules":[` + strings.Join(rules[:40], ",") + `]}`))); err != nil {
		t.Errorf("40 rules are allowed: %v", err)
	}
	if _, err := Parse([]byte(docWith(`{"op":"all","rules":[` + strings.Join(rules, ",") + `]}`))); err == nil {
		t.Error("41 rules must be rejected")
	}
	tags := make([]string, 51)
	for i := range tags {
		tags[i] = fmt.Sprintf(`"t%d"`, i)
	}
	if _, err := Parse([]byte(docWith(`{"op":"all","rules":[{"field":"tag","op":"has_any","value":[` + strings.Join(tags[:50], ",") + `]}]}`))); err != nil {
		t.Errorf("50 values are allowed: %v", err)
	}
	if _, err := Parse([]byte(docWith(`{"op":"all","rules":[{"field":"tag","op":"has_any","value":[` + strings.Join(tags, ",") + `]}]}`))); err == nil {
		t.Error("51 values must be rejected")
	}
	// 20 KB: three legal rules of 50 values with 200 characters each.
	long := make([]string, 50)
	for i := range long {
		long[i] = `"` + strings.Repeat("y", 190) + fmt.Sprintf("%010d", i) + `"`
	}
	rule := `{"field":"tag","op":"has_any","value":[` + strings.Join(long, ",") + `]}`
	if _, err := Parse([]byte(docWith(`{"op":"all","rules":[` + rule + `]}`))); err != nil {
		t.Errorf("one long rule is legal: %v", err)
	}
	if _, err := Parse([]byte(docWith(`{"op":"all","rules":[` + rule + `,` + rule + `,` + rule + `]}`))); err == nil {
		t.Error("a document over 20 KB must be rejected")
	}
}

func TestWhy(t *testing.T) {
	doc, err := Parse([]byte(docWith(`{"op":"all","rules":[{"field":"modified","op":"is_today"},{"field":"tag","op":"has_any","value":["tax"]}]}`)))
	if err != nil {
		t.Fatal(err)
	}
	if got := Why(doc, Names{}); got != "tagged tax" {
		t.Errorf("why = %q", got)
	}
	any, _ := Parse([]byte(docWith(`{"op":"any","rules":[{"field":"tag","op":"has_any","value":["tax"]}]}`)))
	if got := Why(any, Names{}); got != "" {
		t.Errorf("an any group names nothing, got %q", got)
	}
}

// A stored document with task rules still opens: the task rules, the task kind and the due display are dropped.
func TestStoredDocWithTaskRules(t *testing.T) {
	old := `{"version":1,"show":["task","page"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[` +
		`{"field":"assignee","op":"is","value":["me"]},{"field":"tag","op":"has_any","value":["home"]},` +
		`{"op":"any","rules":[{"field":"due","op":"is_today"},{"field":"status","op":"is","value":"open"}]}]},` +
		`"display":{"view":"list","groupBy":"due","sortBy":"due","sortDir":"asc"},` +
		`"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
	if _, err := Parse([]byte(old)); err == nil {
		t.Fatal("a new write with task rules must be rejected")
	}
	doc, err := ParseString(old)
	if err != nil {
		t.Fatalf("a stored document must open: %v", err)
	}
	if len(doc.Show) != 1 || doc.Show[0] != "page" || doc.NoItems {
		t.Errorf("show = %v, noItems = %v", doc.Show, doc.NoItems)
	}
	if doc.Display.SortBy != "modified" || doc.Display.GroupBy != "none" {
		t.Errorf("display = %+v", doc.Display)
	}
	var fields []string
	doc.Root.Walk(func(r Rule) { fields = append(fields, r.Field) })
	if len(fields) != 1 || fields[0] != "tag" {
		t.Errorf("rules = %v", fields)
	}
	if got := Sentence(doc, Names{}); got != "Pages · tagged home" {
		t.Errorf("sentence = %q", got)
	}

	tasksOnly := strings.Replace(old, `"show":["task","page"]`, `"show":["task"]`, 1)
	doc, dropped, err := ParseStored([]byte(tasksOnly))
	if err != nil || !dropped.Any || !dropped.Empty || !doc.NoItems {
		t.Errorf("a tasks-only folder shows nothing: %+v %+v %v", doc, dropped, err)
	}
	if _, dropped, err := ParseStored([]byte(EmptyDoc)); err != nil || dropped.Any {
		t.Errorf("a clean document drops nothing: %+v %v", dropped, err)
	}
}

func TestFormatBytes(t *testing.T) {
	for in, want := range map[int64]string{0: "0 B", 1: "1 B", 1023: "1023 B", 1024: "1.0 KB", 1536: "1.5 KB", 10240: "10 KB", 104857600: "100 MB", 1 << 40: "1.0 TB"} {
		if got := FormatBytes(in); got != want {
			t.Errorf("FormatBytes(%d) = %q, want %q", in, got, want)
		}
	}
}
