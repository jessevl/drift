// @file embeds.go
// @description What a page's markdown export shows for the items embedded in it: a link line, and for a base its first rows as a table.
//
// A base embedded in a page is a live view, so the export keeps the page readable by naming the base (a link that
// Drift resolves, `drift://item/<id>`) and listing its first rows, in the order of the grid. Other embedded items get the
// link line only. An embedded item that was deleted, or that is in another workspace, is left out.
// Used by: downloadMarkdown.
package export

import (
	"encoding/json"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// MaxEmbedRows is how many rows of an embedded base the markdown export lists.
const MaxEmbedRows = 20

// Embed is an item embedded in a page, as far as the markdown export shows it.
type Embed struct {
	Name string
	// Rows is the header and then up to MaxEmbedRows rows, for a base; nil for the other types.
	Rows [][]string
}

// EmbedLookup finds an embedded item by id; false when it is not to be shown.
type EmbedLookup func(id string) (Embed, bool)

// NewEmbedLookup reads embedded items of one workspace from the database.
func NewEmbedLookup(db dbx.Builder, workspace string) EmbedLookup {
	return func(id string) (Embed, bool) {
		var it struct {
			Name string `db:"name"`
			Type string `db:"type"`
			Doc  string `db:"doc"`
		}
		err := db.NewQuery("SELECT name, type, COALESCE(doc, '') AS doc FROM items WHERE id = {:id} AND workspace = {:ws} AND deleted = ''").
			Bind(dbx.Params{"id": id, "ws": workspace}).One(&it)
		if err != nil {
			return Embed{}, false
		}
		embed := Embed{Name: types.DisplayName(it.Name)}
		if it.Type == types.TypeBase {
			embed.Rows = baseRows(db, id, it.Doc)
		}
		return embed, true
	}
}

// baseDoc is the part of a base's document the export reads.
type baseDoc struct {
	FieldOrder []string `json:"fieldOrder"`
	Fields     map[string]struct {
		Name    string `json:"name"`
		Type    string `json:"type"`
		Deleted bool   `json:"deleted"`
		Config  struct {
			Options []struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"options"`
		} `json:"config"`
	} `json:"fields"`
}

// baseRows is the header and the first rows of a base as text; nil when the base has no readable fields.
func baseRows(db dbx.Builder, id, docJSON string) [][]string {
	var doc baseDoc
	if json.Unmarshal([]byte(docJSON), &doc) != nil {
		return nil
	}
	var ids []string
	var header []string
	for _, fid := range doc.FieldOrder {
		if f, ok := doc.Fields[fid]; ok && !f.Deleted {
			ids = append(ids, fid)
			header = append(header, f.Name)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var stored []struct {
		Data string `db:"data"`
	}
	err := db.NewQuery("SELECT COALESCE(data, '') AS data FROM base_rows WHERE base = {:b} AND deleted = '' ORDER BY `order`, id LIMIT {:n}").
		Bind(dbx.Params{"b": id, "n": MaxEmbedRows}).All(&stored)
	if err != nil {
		return nil
	}
	rows := [][]string{header}
	for _, r := range stored {
		data := map[string]json.RawMessage{}
		if r.Data != "" && r.Data != "null" {
			_ = json.Unmarshal([]byte(r.Data), &data)
		}
		row := make([]string, len(ids))
		for i, fid := range ids {
			row[i] = cellText(doc, fid, data[fid])
		}
		rows = append(rows, row)
	}
	return rows
}

// cellText renders one stored cell: options by name, lists joined, dates and numbers as stored.
func cellText(doc baseDoc, fid string, raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	optionName := func(oid string) string {
		for _, o := range doc.Fields[fid].Config.Options {
			if o.ID == oid {
				return o.Name
			}
		}
		return oid
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		if t := doc.Fields[fid].Type; t == "select" || t == "status" {
			return optionName(text)
		}
		return text
	}
	var list []string
	if json.Unmarshal(raw, &list) == nil {
		names := make([]string, len(list))
		for i, v := range list {
			names[i] = optionName(v)
		}
		return strings.Join(names, ", ")
	}
	var flag bool
	if json.Unmarshal(raw, &flag) == nil {
		if flag {
			return "yes"
		}
		return ""
	}
	var number float64
	if json.Unmarshal(raw, &number) == nil {
		return fmt.Sprint(number)
	}
	var span struct {
		Start string `json:"start"`
		End   string `json:"end"`
	}
	if json.Unmarshal(raw, &span) == nil && span.Start != "" {
		if span.End != "" {
			return span.Start + " – " + span.End
		}
		return span.Start
	}
	return ""
}
