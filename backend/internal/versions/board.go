// @file board.go
// @description Restoring a whiteboard: turns an old snapshot into the document that replaces the live one so that every open board follows it.
// Used by: restorePage (pages.go).
//
// Boards merge element by element: the higher `version` wins. A restored document with the old versions would lose to the
// live elements on every device, so the restore writes the snapshot's elements with versions above the live ones, and
// turns live elements the snapshot never had into tombstones with a bumped version. Images are never removed (a file is
// immutable and an undo elsewhere may need it), so the files of both documents are kept.
package versions

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"time"
)

type element = map[string]json.RawMessage

func intOf(raw json.RawMessage) int64 {
	var n float64
	_ = json.Unmarshal(raw, &n)
	return int64(n)
}

func nonce() int64 {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return int64(binary.BigEndian.Uint32(b[:]) >> 1)
}

func bump(el element, above int64, deleted *bool, now time.Time) {
	el["version"], _ = json.Marshal(above + 1)
	el["versionNonce"], _ = json.Marshal(nonce())
	el["updated"], _ = json.Marshal(now.UnixMilli())
	if deleted != nil {
		el["isDeleted"], _ = json.Marshal(*deleted)
	}
}

// sameElement compares two elements by content, ignoring the fields every edit changes.
func sameElement(a, b element) bool {
	skip := map[string]bool{"version": true, "versionNonce": true, "updated": true}
	for k, v := range a {
		if !skip[k] && string(b[k]) != string(v) {
			return false
		}
	}
	for k := range b {
		if _, ok := a[k]; !ok && !skip[k] {
			return false
		}
	}
	return true
}

// RestoreBoardDoc returns the document to store when `snapshot` is restored over `current`.
func RestoreBoardDoc(current, snapshot []byte, now time.Time) ([]byte, error) {
	var cur, snap map[string]json.RawMessage
	if err := json.Unmarshal(current, &cur); err != nil {
		cur = map[string]json.RawMessage{}
	}
	if err := json.Unmarshal(snapshot, &snap); err != nil {
		return nil, fmt.Errorf("read the snapshot: %w", err)
	}
	var curEls, snapEls map[string]element
	_ = json.Unmarshal(cur["elements"], &curEls)
	if err := json.Unmarshal(snap["elements"], &snapEls); err != nil {
		return nil, fmt.Errorf("read the snapshot's elements: %w", err)
	}

	out := map[string]element{}
	for id, el := range snapEls {
		live, had := curEls[id]
		if had && sameElement(el, live) {
			out[id] = live // unchanged: keep the live element so nothing is rewritten
			continue
		}
		restored := element{}
		for k, v := range el {
			restored[k] = v
		}
		above := intOf(el["version"])
		if had {
			above = max(above, intOf(live["version"]))
		}
		bump(restored, above, nil, now)
		out[id] = restored
	}
	for id, live := range curEls {
		if _, inSnapshot := snapEls[id]; inSnapshot {
			continue
		}
		if string(live["isDeleted"]) == "true" {
			out[id] = live
			continue
		}
		tomb := element{}
		for k, v := range live {
			tomb[k] = v
		}
		gone := true
		bump(tomb, intOf(live["version"]), &gone, now)
		out[id] = tomb
	}

	files := map[string]json.RawMessage{}
	var curFiles, snapFiles map[string]json.RawMessage
	_ = json.Unmarshal(cur["files"], &curFiles)
	_ = json.Unmarshal(snap["files"], &snapFiles)
	for id, f := range curFiles {
		files[id] = f
	}
	for id, f := range snapFiles {
		files[id] = f
	}

	result := map[string]any{"elements": out, "files": files}
	if appState, ok := snap["appState"]; ok {
		result["appState"] = appState
	} else {
		result["appState"] = map[string]any{}
	}
	return json.Marshal(result)
}
