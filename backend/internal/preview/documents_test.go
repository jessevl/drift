// @file documents_test.go
// @description Tests the text derivation for whiteboards and task lists, and excerpt shortening.
package preview

import "testing"

func TestWhiteboardText(t *testing.T) {
	doc := `{"elements":{
		"b":{"id":"b","type":"text","text":"second   note"},
		"a":{"id":"a","type":"text","text":"First\nnote"},
		"c":{"id":"c","type":"rectangle"},
		"d":{"id":"d","type":"text","text":"gone","isDeleted":true},
		"e":{"id":"e","type":"text","text":"   "}
	},"appState":{},"files":{}}`
	if got, want := WhiteboardText(doc), "First note second note"; got != want {
		t.Errorf("got %q, want %q", got, want)
	}
	for _, bad := range []string{"", "nope", `{"elements":[]}`, `{}`} {
		if got := WhiteboardText(bad); got != "" {
			t.Errorf("WhiteboardText(%q) = %q", bad, got)
		}
	}
}

func TestTasksText(t *testing.T) {
	if got := TasksText(`{"sections":[{"id":"1","name":"Today"},{"id":"2","name":" "},{"name":"Later"}],"viewSettings":{}}`); got != "Today Later" {
		t.Errorf("got %q", got)
	}
	if TasksText("nope") != "" || TasksText(`{}`) != "" {
		t.Error("invalid or empty docs give no text")
	}
}

func TestExcerpt(t *testing.T) {
	if got := Excerpt("  short   text ", 50); got != "short text" {
		t.Errorf("got %q", got)
	}
	if got := Excerpt("one two three four five six seven", 15); got != "one two three" {
		t.Errorf("got %q", got)
	}
	if got := Excerpt("日本語日本語日本語日本語", 4); got != "日本語日" {
		t.Errorf("got %q", got)
	}
}
