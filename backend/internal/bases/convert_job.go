// @file convert_job.go
// @description The bookkeeping that makes a field type conversion resumable: the `converting` marker in the base document and the job that finishes a conversion a request could not.
// Used by: convert.go (the convert endpoint), RegisterJobs (the resume job).
//
// A conversion rewrites rows in batches that are each their own transaction, so it can stop midway. Before the first
// batch the document gets `converting: {<field id>: {to, config, by, since}}`; the field's new type is saved together
// with the removal of that key, so the field changes type only when every row is done. While the marker is there the
// field still has its old type, clients show it as converting, and a convert request for the same target (or the
// resume job, queued when a request fails) runs the scan again: cells already converted come out as unchanged.
package bases

import (
	"context"
	"encoding/json"
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
	"drift/internal/types/pkg"
)

// ConvertJobType is the job type that finishes the pending conversions of a base; the target is the base id.
const ConvertJobType = "baseconvert"

// withConverting returns the document with the conversion marker of a field set, or removed when job is nil.
func withConverting(doc json.RawMessage, fid string, job *ConvertJob) (json.RawMessage, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(doc, &top); err != nil || top == nil {
		return nil, fmt.Errorf("read base document: %v", err)
	}
	marks := map[string]json.RawMessage{}
	if raw, ok := top["converting"]; ok {
		if err := json.Unmarshal(raw, &marks); err != nil {
			return nil, fmt.Errorf("read converting marks: %w", err)
		}
	}
	if job == nil {
		delete(marks, fid)
	} else {
		raw, err := json.Marshal(job)
		if err != nil {
			return nil, err
		}
		marks[fid] = raw
	}
	if len(marks) == 0 {
		delete(top, "converting")
	} else {
		raw, _ := json.Marshal(marks)
		top["converting"] = raw
	}
	return json.Marshal(top)
}

// setConverting writes (or with nil removes) the conversion marker of a field.
func setConverting(app core.App, baseID, fid string, job *ConvertJob) error {
	return app.RunInTransaction(func(tx core.App) error {
		rec, err := tx.FindRecordById("items", baseID)
		if err != nil {
			return fmt.Errorf("load base %s: %w", baseID, err)
		}
		doc, err := withConverting(json.RawMessage(rec.GetString("doc")), fid, job)
		if err != nil {
			return err
		}
		if err := pkg.ValidateDoc("base", doc); err != nil {
			return fmt.Errorf("base document with converting mark: %w", err)
		}
		rec.Set("doc", string(doc))
		return tx.Save(rec)
	})
}

// queueConvertResume asks the job manager to finish the pending conversions of a base (no manager: the next request does).
func queueConvertResume(app core.App, baseID string) {
	if m := jobs.Get(app); m != nil {
		if _, err := m.Enqueue(context.Background(), ConvertJobType, baseID, clock()); err != nil {
			app.Logger().Error("enqueue field conversion", "base", baseID, "error", err)
		}
	}
}

// ResumeConversions finishes every conversion a base has pending, each with the target it started with. A marker whose
// field is gone, or already has the target type, is dropped.
func ResumeConversions(app core.App, baseID string) error {
	b, err := LoadBase(app.DB(), baseID)
	if err != nil {
		return err
	}
	for fid, job := range b.Doc.Converting {
		from, ok := b.Doc.field(fid)
		if !ok || from.Type == job.To {
			if err := setConverting(app, baseID, fid, nil); err != nil {
				return err
			}
			continue
		}
		c, cfg, err := prepareConvert(from, ConvertRequest{Type: job.To, Config: job.Config, Apply: true})
		if err != nil {
			return fmt.Errorf("resume conversion of %s in %s: %w", fid, baseID, err)
		}
		actor := job.By
		if _, err := app.FindRecordById("users", actor); err != nil {
			actor = "" // the person who started it is gone: the rows keep their last editor
		}
		if _, err := runConvert(app, b, c, fid, cfg, job.Config, actor, true); err != nil {
			return err
		}
	}
	return nil
}
