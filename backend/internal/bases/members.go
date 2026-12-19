// @file members.go
// @description The check of member cells: every user id a member cell holds must belong to the base's workspace, so a cell never names a stranger (and a client cannot probe user ids through it). Ids are looked up once per batch on the unique membership index.
// Used by: batch (mergeCells).
package bases

import (
	"encoding/json"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
)

// memberIDs reads the ids of a member cell: one id or a list of them (checkCell has checked the shape).
func memberIDs(v json.RawMessage) []string {
	if isNull(v) {
		return nil
	}
	var one string
	if json.Unmarshal(v, &one) == nil {
		if one == "" {
			return nil
		}
		return []string{one}
	}
	var many []string
	_ = json.Unmarshal(v, &many)
	return many
}

// checkMembers rejects a member cell that names someone who is not a member of the base's workspace. Ids the cell
// already held pass, so a person who left the workspace can stay in a cell (or be removed from it) without blocking
// the edit.
func (s *batchState) checkMembers(f FieldDef, v, before json.RawMessage) error {
	held := map[string]bool{}
	for _, id := range memberIDs(before) {
		held[id] = true
	}
	var ids []string
	for _, id := range memberIDs(v) {
		if !held[id] {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	if s.members == nil {
		s.members = map[string]bool{}
	}
	var unknown []string
	for _, id := range ids {
		if _, seen := s.members[id]; !seen {
			unknown = append(unknown, id)
		}
	}
	if len(unknown) > 0 {
		params := dbx.Params{"ws": s.base.Workspace}
		holders := make([]string, len(unknown))
		for i, id := range unknown {
			key := fmt.Sprintf("u%d", i)
			params[key] = id
			holders[i] = "{:" + key + "}"
			s.members[id] = false
		}
		var found []string
		err := s.tx.DB().NewQuery("SELECT user FROM workspace_members WHERE workspace = {:ws} AND user IN (" + strings.Join(holders, ", ") + ")").Bind(params).Column(&found)
		if err != nil {
			return fmt.Errorf("check members of %s: %w", s.base.Workspace, err)
		}
		for _, id := range found {
			s.members[id] = true
		}
	}
	for _, id := range ids {
		if !s.members[id] {
			return opError(f.Name + " expects members of this workspace")
		}
	}
	return nil
}
