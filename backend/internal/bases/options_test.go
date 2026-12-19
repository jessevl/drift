// @file options_test.go
// @description Tests of the option merge and delete endpoint (cells rewritten, kept text, the option removed from the field, errors) and of member cells, which take only members of the base's workspace.
package bases_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"drift/internal/bases"
	"drift/internal/testutil"
)

func (w *world) options(token, fid, body string) (int, map[string]json.RawMessage) {
	w.t.Helper()
	return w.post("/api/bases/"+w.base.Id+"/fields/"+fid+"/options", token, body)
}

func (w *world) optionIDs(fid string) string {
	w.t.Helper()
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		w.t.Fatal(err)
	}
	var doc struct {
		Fields map[string]struct {
			Config struct {
				Options []struct {
					ID string `json:"id"`
				} `json:"options"`
			} `json:"config"`
		} `json:"fields"`
	}
	if err := json.Unmarshal([]byte(rec.GetString("doc")), &doc); err != nil {
		w.t.Fatal(err)
	}
	ids := []string{}
	for _, o := range doc.Fields[fid].Config.Options {
		ids = append(ids, o.ID)
	}
	return strings.Join(ids, ",")
}

func TestMergeOptionRewritesCellsAndRemovesIt(t *testing.T) {
	w := newWorld(t)
	w.seed()
	code, out := w.options(w.member, "f_stat", `{"op":"merge","option":"o_todo","into":"o_done"}`)
	if code != http.StatusOK || string(out["rewritten"]) != "2" {
		t.Fatalf("merge = %d %s", code, out["rewritten"])
	}
	for _, id := range []string{row1, row5, row3} {
		if got := string(w.row(id).Data["f_stat"]); got != `"o_done"` {
			t.Errorf("%s status = %s", id, got)
		}
	}
	if got := w.optionIDs("f_stat"); got != "o_doing,o_done" {
		t.Errorf("options = %s", got)
	}
	// A multi-select keeps each option once.
	if code, _ := w.options(w.member, "f_tags", `{"op":"merge","option":"t_a","into":"t_b"}`); code != http.StatusOK {
		t.Fatalf("merge tags = %d", code)
	}
	if got := string(w.row(row2).Data["f_tags"]); got != `["t_b"]` {
		t.Errorf("row 2 tags = %s", got)
	}
}

func TestDeleteOptionClearsCellsAndKeepsTheName(t *testing.T) {
	w := newWorld(t)
	w.seed()
	code, out := w.options(w.member, "f_tags", `{"op":"delete","option":"t_b"}`)
	if code != http.StatusOK || string(out["rewritten"]) != "2" {
		t.Fatalf("delete = %d %s", code, out["rewritten"])
	}
	r2 := w.row(row2)
	if string(r2.Data["f_tags"]) != `["t_a"]` || string(r2.Data[bases.RawPrefix+"f_tags"]) != `"Beta"` {
		t.Errorf("row 2 = %s kept %s", r2.Data["f_tags"], r2.Data[bases.RawPrefix+"f_tags"])
	}
	if got := w.optionIDs("f_tags"); got != "t_a,t_c" {
		t.Errorf("options = %s", got)
	}
	if code, _ := w.options(w.member, "f_stat", `{"op":"delete","option":"o_doing"}`); code != http.StatusOK {
		t.Fatalf("delete status = %d", code)
	}
	r2 = w.row(row2)
	if _, has := r2.Data["f_stat"]; has || string(r2.Data[bases.RawPrefix+"f_stat"]) != `"Doing"` {
		t.Errorf("row 2 status = %s kept %s", r2.Data["f_stat"], r2.Data[bases.RawPrefix+"f_stat"])
	}
}

func TestOptionRequestsAreChecked(t *testing.T) {
	w := newWorld(t)
	w.seed()
	cases := []struct {
		token, fid, body string
		want             int
	}{
		{w.other, "f_stat", `{"op":"delete","option":"o_todo"}`, http.StatusForbidden},
		{w.member, "f_stat", `{"op":"delete","option":"o_nope"}`, http.StatusBadRequest},
		{w.member, "f_stat", `{"op":"merge","option":"o_todo"}`, http.StatusBadRequest},
		{w.member, "f_stat", `{"op":"merge","option":"o_todo","into":"o_todo"}`, http.StatusBadRequest},
		{w.member, "f_stat", `{"op":"rename","option":"o_todo"}`, http.StatusBadRequest},
		{w.member, "f_name", `{"op":"delete","option":"o_todo"}`, http.StatusBadRequest},
		{w.member, "f_none", `{"op":"delete","option":"o_todo"}`, http.StatusNotFound},
	}
	for _, c := range cases {
		if code, _ := w.options(c.token, c.fid, c.body); code != c.want {
			t.Errorf("%s %s = %d, want %d", c.fid, c.body, code, c.want)
		}
	}
	if got := w.optionIDs("f_stat"); got != "o_todo,o_doing,o_done" {
		t.Errorf("a refused request changed the options: %s", got)
	}
}

func TestMemberCellsTakeOnlyWorkspaceMembers(t *testing.T) {
	w := newWorld(t)
	w.base = w.newBase("People.dbase", `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_owner","f_team"],"fields":{
 "f_name":{"id":"f_name","name":"Name","type":"text"},
 "f_owner":{"id":"f_owner","name":"Owner","type":"member"},
 "f_team":{"id":"f_team","name":"Team","type":"member","config":{"multiple":true}}},"views":{},"viewOrder":[],"autoSeq":1}`)
	stranger := testutil.CreateUser(t, w.s.App, "stranger@example.com")
	res := w.apply(
		bases.Op{Op: "create", ID: row1, Cells: map[string]bases.CellIn{"f_owner": cell(w.user.Id, hlc(1, "aa")), "f_team": cell([]string{w.user.Id}, hlc(1, "aa"))}},
		bases.Op{Op: "create", ID: row2, Cells: map[string]bases.CellIn{"f_owner": cell(stranger.Id, hlc(1, "aa"))}},
		bases.Op{Op: "create", ID: row3, Cells: map[string]bases.CellIn{"f_team": cell([]string{w.user.Id, stranger.Id}, hlc(1, "aa"))}},
	)
	if len(res.Rejected) != 2 || res.Rejected[0].Index != 1 || res.Rejected[1].Index != 2 || !strings.Contains(res.Rejected[0].Error, "members of this workspace") {
		t.Fatalf("rejected = %+v", res.Rejected)
	}
	if got := string(w.row(row1).Data["f_owner"]); got != `"`+w.user.Id+`"` {
		t.Errorf("owner = %s", got)
	}
}
