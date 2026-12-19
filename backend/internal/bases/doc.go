// @file doc.go
// @description The schema-and-views document of a base (`items.doc`) as the server reads it: field definitions, select options and the field-type families the row code branches on.
// Used by: rows, query, aggregate, package.
//
// The document is the client's to write (keyed patches per field and view); the server only reads what it needs to
// validate cells, compile filters and derive links. Everything else in a field's `config` or a view is opaque here.
package bases

import (
	"encoding/json"
	"fmt"
	"regexp"
)

// FieldType is the type of a field, listed in docs/product.md (Bases).
type FieldType string

// The field types.
const (
	TypeText           FieldType = "text"
	TypeLongText       FieldType = "longText"
	TypeNumber         FieldType = "number"
	TypeCheckbox       FieldType = "checkbox"
	TypeSelect         FieldType = "select"
	TypeMultiSelect    FieldType = "multiSelect"
	TypeStatus         FieldType = "status"
	TypeDate           FieldType = "date"
	TypeRating         FieldType = "rating"
	TypeProgress       FieldType = "progress"
	TypeURL            FieldType = "url"
	TypeEmail          FieldType = "email"
	TypePhone          FieldType = "phone"
	TypeMember         FieldType = "member"
	TypeAttachment     FieldType = "attachment"
	TypeRelation       FieldType = "relation"
	TypeLookup         FieldType = "lookup"
	TypeRollup         FieldType = "rollup"
	TypeFormula        FieldType = "formula"
	TypeAutoNumber     FieldType = "autoNumber"
	TypeCreatedTime    FieldType = "createdTime"
	TypeLastEditedTime FieldType = "lastEditedTime"
	TypeCreatedBy      FieldType = "createdBy"
	TypeLastEditedBy   FieldType = "lastEditedBy"
	TypePage           FieldType = "page"
	TypeItem           FieldType = "item"
)

// computed reports whether the value is derived by the server and kept in `calc`.
func (t FieldType) computed() bool {
	switch t {
	case TypeFormula, TypeLookup, TypeRollup, TypeAutoNumber:
		return true
	}
	return false
}

// virtual reports whether the value is read from a row column.
func (t FieldType) virtual() bool {
	switch t {
	case TypeCreatedTime, TypeLastEditedTime, TypeCreatedBy, TypeLastEditedBy:
		return true
	}
	return false
}

// textual reports whether cells are plain strings that text operators apply to.
func (t FieldType) textual() bool {
	switch t {
	case TypeText, TypeLongText, TypeURL, TypeEmail, TypePhone:
		return true
	}
	return false
}

// numeric reports whether cells are numbers.
func (t FieldType) numeric() bool {
	switch t {
	case TypeNumber, TypeRating, TypeProgress, TypeAutoNumber:
		return true
	}
	return false
}

// Option is one choice of a select, multi-select or status field.
type Option struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty"`
	Group string `json:"group,omitempty"`
}

// FieldDef is a field of the schema.
type FieldDef struct {
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Type        FieldType       `json:"type"`
	Config      json.RawMessage `json:"config,omitempty"`
	Description string          `json:"description,omitempty"`
	ReadOnly    bool            `json:"readOnly,omitempty"`
	Deleted     bool            `json:"deleted,omitempty"`
}

// options reads config.options.
func (f FieldDef) options() []Option {
	var cfg struct {
		Options []Option `json:"options"`
	}
	if len(f.Config) == 0 || json.Unmarshal(f.Config, &cfg) != nil {
		return nil
	}
	return cfg.Options
}

// multiple reports whether a member or item field holds several values (config.multiple, true for relations).
func (f FieldDef) multiple() bool {
	switch f.Type {
	case TypeMultiSelect, TypeAttachment, TypeRelation, TypeItem:
		return true
	case TypeMember:
		var cfg struct {
			Multiple bool `json:"multiple"`
		}
		_ = json.Unmarshal(f.Config, &cfg)
		return cfg.Multiple
	}
	return false
}

// ConvertJob is a field type conversion in progress. It is written to the document before the first row is rewritten
// and removed together with the field's new type, so a failure in between leaves the field marked as converting and
// the next convert request or the resume job finishes it with the same target.
type ConvertJob struct {
	To     FieldType       `json:"to"`
	Config json.RawMessage `json:"config,omitempty"`
	By     string          `json:"by,omitempty"`
	Since  string          `json:"since,omitempty"`
}

// Doc is the part of the base document the server reads.
type Doc struct {
	Version      int                        `json:"version"`
	PrimaryField string                     `json:"primaryField"`
	Fields       map[string]FieldDef        `json:"fields"`
	FieldOrder   []string                   `json:"fieldOrder"`
	Views        map[string]json.RawMessage `json:"views"`
	ViewOrder    []string                   `json:"viewOrder"`
	// Converting holds the field type conversions that started and have not finished, by field id (see convert.go).
	Converting map[string]ConvertJob `json:"converting,omitempty"`
	// TimeZone is the base's IANA zone: the day today() and now() formulas use and the zone their scheduled
	// recompute follows. Empty is UTC.
	TimeZone string `json:"timeZone,omitempty"`

	// selfID is the id of the base item the document belongs to (set by LoadBase), so a relation to the same base is recognizable.
	selfID string
}

// fieldIDPattern is the shape of field ids ("f_" and base36 characters). Ids reach SQL only as bound JSON paths, and
// as part of an index name once validated here, so nothing else may pass.
var fieldIDPattern = regexp.MustCompile(`^[A-Za-z0-9_]{1,40}$`)

// ParseDoc reads a stored document. An empty document is a base with no fields yet.
func ParseDoc(raw string) (*Doc, error) {
	d := &Doc{Fields: map[string]FieldDef{}}
	if raw == "" || raw == "null" {
		return d, nil
	}
	if err := json.Unmarshal([]byte(raw), d); err != nil {
		return nil, fmt.Errorf("read base document: %w", err)
	}
	if d.Fields == nil {
		d.Fields = map[string]FieldDef{}
	}
	for id, f := range d.Fields {
		if f.ID == "" {
			f.ID = id
			d.Fields[id] = f
		}
	}
	return d, nil
}

// field returns a live field by id.
func (d *Doc) field(id string) (FieldDef, bool) {
	f, ok := d.Fields[id]
	if !ok || f.Deleted || !fieldIDPattern.MatchString(id) {
		return FieldDef{}, false
	}
	return f, true
}

// view returns a view's raw definition.
func (d *Doc) view(id string) (json.RawMessage, bool) {
	v, ok := d.Views[id]
	return v, ok
}

// linkKinds are the field types whose cells become base_links rows, and the kind each writes.
func linkKind(t FieldType) string {
	switch t {
	case TypeRelation:
		return "r"
	case TypePage, TypeItem:
		return "i"
	case TypeAttachment:
		return "a"
	}
	return ""
}
