#!/usr/bin/env node
/**
 * @file gen-types.mjs
 * @description Validates shared/item-types.json against its JSON Schema and generates the Go and TypeScript registries.
 *
 * Usage: node scripts/gen-types.mjs [--root <dir>]
 *   --root  repository root to read from and write to (default: the repo containing this script).
 *           scripts/check-generated.sh uses it to regenerate into a temporary copy and diff.
 *
 * Outputs (never edit them by hand; run `make gen`):
 *   frontend/src/generated/itemTypes.ts
 *   frontend/src/generated/looks.ts       (the photo editor's film looks, from shared/looks/*.json)
 *   backend/internal/types/generated.go   (formatted with gofmt)
 *   frontend/src/generated/formulaFunctions.ts and backend/internal/bases/formula/manifest_generated.go
 *                                          (the formula functions, from shared/formula-functions.json)
 *
 * Plain Node with no dependencies, so the validator below implements only the JSON Schema keywords
 * that item-types.schema.json uses: type, enum, pattern, minimum, minItems, required, properties,
 * additionalProperties, items, and local $ref.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootArgIndex = process.argv.indexOf('--root');
const root = rootArgIndex > -1 ? path.resolve(process.argv[rootArgIndex + 1] ?? '') : path.resolve(here, '..');

const manifestPath = path.join(root, 'shared/item-types.json');
const schemaPath = path.join(root, 'shared/item-types.schema.json');
const tsOut = path.join(root, 'frontend/src/generated/itemTypes.ts');
const goOut = path.join(root, 'backend/internal/types/generated.go');

function fail(message) {
  console.error(`gen-types: ${message}`);
  process.exit(1);
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return fail(`cannot read ${path.relative(root, file)}: ${err.message}`);
  }
};

// ---------------------------------------------------------------- validation

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesType(value, expected) {
  const actual = typeOf(value);
  return expected === actual || (expected === 'number' && actual === 'integer');
}

function resolveRef(schema, ref) {
  if (!ref.startsWith('#/')) fail(`unsupported $ref ${ref}`);
  return ref.slice(2).split('/').reduce((node, key) => node?.[key], schema);
}

/** Returns a list of error strings; empty means valid. */
function validate(rootSchema, node, value, at) {
  if (node.$ref) return validate(rootSchema, resolveRef(rootSchema, node.$ref), value, at);
  const errors = [];

  if (node.type !== undefined) {
    const allowed = Array.isArray(node.type) ? node.type : [node.type];
    if (!allowed.some((t) => matchesType(value, t))) {
      return [`${at}: expected ${allowed.join(' or ')}, got ${typeOf(value)}`];
    }
  }
  if (node.enum && !node.enum.includes(value)) errors.push(`${at}: ${JSON.stringify(value)} is not one of ${node.enum.join(', ')}`);
  if (typeof value === 'string' && node.pattern && !new RegExp(node.pattern).test(value)) {
    errors.push(`${at}: ${JSON.stringify(value)} does not match ${node.pattern}`);
  }
  if (typeof value === 'number' && node.minimum !== undefined && value < node.minimum) errors.push(`${at}: below minimum ${node.minimum}`);

  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) errors.push(`${at}: needs at least ${node.minItems} items`);
    if (node.items) value.forEach((item, i) => errors.push(...validate(rootSchema, node.items, item, `${at}[${i}]`)));
  }

  if (typeOf(value) === 'object') {
    for (const key of node.required ?? []) if (!(key in value)) errors.push(`${at}: missing "${key}"`);
    for (const [key, child] of Object.entries(value)) {
      const sub = node.properties?.[key];
      if (sub) errors.push(...validate(rootSchema, sub, child, `${at}.${key}`));
      else if (node.additionalProperties === false) errors.push(`${at}: unknown property "${key}"`);
    }
  }
  return errors;
}

/** Rules the schema cannot express. */
function checkSemantics(types) {
  const errors = [];
  const seen = { type: new Set(), extension: new Set(), format: new Set() };
  const containerExts = [];
  for (const t of types) {
    for (const key of ['type', 'extension', 'format']) {
      if (t[key] === null) continue;
      if (seen[key].has(t[key])) errors.push(`duplicate ${key} ${t[key]}`);
      seen[key].add(t[key]);
    }
    if (t.containerExtension != null) {
      if (t.extension === null) errors.push(`${t.type}: containerExtension needs an extension`);
      containerExts.push(t.containerExtension);
    }
    const native = t.storage === 'doc';
    if (native && (t.extension === null || t.format === null || t.formatVersion === null || t.mime === null)) {
      errors.push(`${t.type}: native types (storage "doc") need extension, mime, format and formatVersion`);
    }
    if (!native && (t.extension !== null || t.format !== null || t.formatVersion !== null)) {
      errors.push(`${t.type}: only native types may have an extension or package format`);
    }
    if (t.container && t.storage !== 'none') errors.push(`${t.type}: containers have no storage`);
  }
  for (const ext of containerExts) if (seen.extension.has(ext)) errors.push(`duplicate extension ${ext}`);
  if (new Set(containerExts).size !== containerExts.length) errors.push('duplicate containerExtension');
  if (types.filter((t) => t.container).length !== 1) errors.push('exactly one type must be the container (folder)');
  for (const required of ['folder', 'file']) if (!seen.type.has(required)) errors.push(`the "${required}" type is required`);
  return errors;
}

// ---------------------------------------------------------------- generation

const HEADER = 'Code generated by scripts/gen-types.mjs from shared/item-types.json. DO NOT EDIT.';
const pascal = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const goString = (v) => (v === null ? '""' : JSON.stringify(v));

function generateTs(types) {
  const q = (v) => (v === null ? 'null' : JSON.stringify(v).replace(/"/g, "'"));
  const entries = types
    .map(
      (t) => `  ${t.type}: {
    type: '${t.type}',
    extension: ${q(t.extension)},
    containerExtension: ${q(t.containerExtension ?? null)},
    storage: '${t.storage}',
    mime: ${q(t.mime)},
    syncPolicy: '${t.syncPolicy}',
    container: ${t.container},
    styleable: ${t.styleable === true},
    versioned: ${t.versioned === true},
    dedicatedView: '${t.dedicatedView}',
    format: ${q(t.format)},
    formatVersion: ${t.formatVersion === null ? 'null' : t.formatVersion},
    glyph: { background: '${t.glyph.background}', color: '${t.glyph.color}', icon: '${t.glyph.icon}', badge: ${t.glyph.badge ? `'${t.glyph.badge}'` : 'null'} },
  },`,
    )
    .join('\n');

  return `// ${HEADER}
// Source: shared/item-types.json. Regenerate with \`make gen\`.

export const ITEM_TYPES = [${types.map((t) => `'${t.type}'`).join(', ')}] as const;

export type ItemType = (typeof ITEM_TYPES)[number];

export interface ItemTypeSpec {
  readonly type: ItemType;
  /** Native extension including the dot (".dpage"), or null for folders and files. */
  readonly extension: string | null;
  /** Extension of the type when it holds children (".dpages": a page with subpages), or null. */
  readonly containerExtension: string | null;
  readonly storage: 'none' | 'doc' | 'blob';
  readonly mime: string | null;
  readonly syncPolicy: 'full' | 'skeleton' | 'lazy';
  readonly container: boolean;
  /** Whether items of the type can carry their own color and icon (not uploaded files). */
  readonly styleable: boolean;
  /** Whether the server keeps a browsable history of snapshots of the item's document. */
  readonly versioned: boolean;
  readonly dedicatedView: 'drive' | 'photos' | 'pages' | 'tasks' | 'whiteboards' | 'bases';
  /** Package format id ("drift/page") and version for native types, otherwise null. */
  readonly format: string | null;
  readonly formatVersion: number | null;
  readonly glyph: { readonly background: string; readonly color: string; readonly icon: string; /** A mark drawn on the glyph, or null. */ readonly badge: 'lens' | null };
}

export const ITEM_TYPE_SPECS: Readonly<Record<ItemType, ItemTypeSpec>> = {
${entries}
};
`;
}

function generateGo(types) {
  const consts = types.map((t) => `\tType${pascal(t.type)} = ${JSON.stringify(t.type)}`).join('\n');
  const defs = types
    .map(
      (t) => `\t{
\t\tType: Type${pascal(t.type)},
\t\tExtension: ${goString(t.extension)},
\t\tContainerExt: ${goString(t.containerExtension ?? null)},
\t\tStorage: ${JSON.stringify(t.storage)},
\t\tMime: ${goString(t.mime)},
\t\tSyncPolicy: ${JSON.stringify(t.syncPolicy)},
\t\tContainer: ${t.container},
\t\tVersioned: ${t.versioned === true},
\t\tDedicatedView: ${JSON.stringify(t.dedicatedView)},
\t\tFormat: ${goString(t.format)},
\t\tFormatVersion: ${t.formatVersion ?? 0},
\t},`,
    )
    .join('\n');

  return `// ${HEADER}

package types

// Item type identifiers, as stored in items.type.
const (
${consts}
)

// Def describes one item type. Empty strings and zero values mean "not applicable".
type Def struct {
\tType          string
\tExtension     string // native extension including the dot (".dpage")
\tContainerExt   string // extension when the item holds children (".dpages" for a page with subpages), or ""
\tStorage       string // "none", "doc" or "blob"
\tMime          string
\tSyncPolicy    string // "full", "skeleton" or "lazy"
\tContainer     bool
\tVersioned     bool // the server keeps snapshots of doc (page history)
\tDedicatedView string
\tFormat        string // package format id ("drift/page")
\tFormatVersion int
}

// defs is the lookup table, in manifest order.
var defs = []Def{
${defs}
}
`;
}

// ---------------------------------------------------------------- smart-folder catalog

const smartPath = path.join(root, 'shared/smart-fields.json');
const smartTsOut = path.join(root, 'frontend/src/generated/smartFields.ts');
const smartGoOut = path.join(root, 'backend/internal/smart/fields_generated.go');

const goList = (items) => `[]string{${items.map((i) => JSON.stringify(i)).join(', ')}}`;

function generateSmartTs(catalog) {
  return `// ${HEADER}
// Source: shared/smart-fields.json. Regenerate with \`make gen\`.

export const SMART_SHOW_KINDS = ${JSON.stringify(catalog.showKinds)} as const;
export type SmartShowKind = (typeof SMART_SHOW_KINDS)[number];

export const SMART_DURATION_UNITS = ${JSON.stringify(catalog.durationUnits)} as const;
export type SmartDurationUnit = (typeof SMART_DURATION_UNITS)[number];

/** The shape of a rule's value; each operator names one. */
export type SmartValueKind = 'none' | 'kinds' | 'text' | 'words' | 'tags' | 'people' | 'status' | 'duration' | 'date' | 'daterange' | 'bytes' | 'bytesrange' | 'bool' | 'place' | 'geo' | 'bases';

export interface SmartOperatorSpec {
  readonly id: string;
  readonly label: string;
  readonly value: SmartValueKind;
  /** Narrower than the field's own applicable kinds, when set. */
  readonly applies?: readonly SmartShowKind[];
}

export interface SmartFieldSpec {
  readonly id: string;
  readonly label: string;
  /** The shown kinds this field can match; the others never match a rule on it. */
  readonly applies: readonly SmartShowKind[];
  /** A rule on this field names a field of each base (\`column\`, matched by name): the fields of records. */
  readonly column?: boolean;
  readonly ops: readonly SmartOperatorSpec[];
}

export const SMART_FIELDS: readonly SmartFieldSpec[] = ${JSON.stringify(catalog.fields, null, 2)};
`;
}

function generateSmartGo(catalog) {
  const fields = catalog.fields
    .map((f) => {
      const ops = f.ops
        .map((o) => `{ID: ${JSON.stringify(o.id)}, Label: ${JSON.stringify(o.label)}, Value: ${JSON.stringify(o.value)}, Applies: ${o.applies ? goList(o.applies) : 'nil'}}`)
        .join(',\n\t\t\t');
      const column = f.column ? ', Column: true' : '';
      return `\t{ID: ${JSON.stringify(f.id)}, Label: ${JSON.stringify(f.label)}, Applies: ${goList(f.applies)}${column}, Ops: []OperatorDef{\n\t\t\t${ops},\n\t\t}}`;
    })
    .join(',\n');
  return `// ${HEADER}

package smart

// ShowKinds are the kinds a smart folder can show.
var ShowKinds = ${goList(catalog.showKinds)}

// DurationUnits are the units of relative dates.
var DurationUnits = ${goList(catalog.durationUnits)}

// Catalog lists the rule fields, in the order the builder offers them.
var Catalog = []FieldDef{
${fields},
}
`;
}

// ---------------------------------------------------------------- formula functions

const formulaPath = path.join(root, 'shared/formula-functions.json');
const formulaTsOut = path.join(root, 'frontend/src/generated/formulaFunctions.ts');
const formulaGoOut = path.join(root, 'backend/internal/bases/formula/manifest_generated.go');
const ARG_TYPES = new Set(['any', 'number', 'text', 'boolean', 'date', 'list', 'lambda', 'name']);
const RESULT_RULE = /^(any|number|text|boolean|date|list|branches|minmax|arg:\d|item:\d|lambda:\d)$/;

/** Checks the manifest: unique names and aliases (ignoring case), known argument types and result rules. */
function checkFormulaFunctions(fns) {
  const seen = new Set();
  for (const f of fns) {
    for (const name of [f.name, ...(f.aliases ?? [])]) {
      const key = String(name).toLowerCase();
      if (!/^[a-z][a-z0-9]*$/i.test(name)) fail(`formula-functions.json: bad name ${name}`);
      if (seen.has(key)) fail(`formula-functions.json: ${name} is listed twice`);
      seen.add(key);
    }
    if (!RESULT_RULE.test(f.result)) fail(`formula-functions.json: ${f.name} has an unknown result rule ${f.result}`);
    if (typeof f.doc !== 'string' || typeof f.example !== 'string') fail(`formula-functions.json: ${f.name} needs doc and example`);
    f.args.forEach((a, i) => {
      if (!ARG_TYPES.has(a.type)) fail(`formula-functions.json: ${f.name} argument ${a.name} has an unknown type ${a.type}`);
      if (a.rest && i !== f.args.length - 1) fail(`formula-functions.json: only the last argument of ${f.name} may repeat`);
    });
  }
}

/** The signature a person reads: `left(text, count)`, optional arguments in brackets, a repeated one with dots. */
const signatureOf = (f) => `${f.name}(${f.args.map((a) => (a.rest ? `${a.name}...` : a.optional ? `[${a.name}]` : a.name)).join(', ')})`;

function generateFormulaTs(fns) {
  const specs = fns.map((f) => ({ name: f.name, aliases: f.aliases ?? [], category: f.category, args: f.args.map((a) => ({ name: a.name, type: a.type, ...(a.optional ? { optional: true } : {}), ...(a.rest ? { rest: true } : {}) })), result: f.result, signature: signatureOf(f), doc: f.doc, example: f.example }));
  return `// Code generated by scripts/gen-types.mjs from shared/formula-functions.json. DO NOT EDIT.
// Regenerate with \`make gen\`.

export type FormulaArgType = 'any' | 'number' | 'text' | 'boolean' | 'date' | 'list' | 'lambda' | 'name';

export interface FormulaArgSpec {
  readonly name: string;
  readonly type: FormulaArgType;
  readonly optional?: boolean;
  readonly rest?: boolean;
}

export interface FormulaFunctionSpec {
  /** The name as shown; calls ignore case. */
  readonly name: string;
  readonly aliases: readonly string[];
  readonly category: 'text' | 'math' | 'logic' | 'date' | 'list';
  readonly args: readonly FormulaArgSpec[];
  /** The result type rule (see shared/formula-functions.json). */
  readonly result: string;
  readonly signature: string;
  readonly doc: string;
  readonly example: string;
}

export const FORMULA_FUNCTIONS: readonly FormulaFunctionSpec[] = ${JSON.stringify(specs, null, 2)};

/** Every name a formula can call (names and aliases, as shown), for completion. */
export const FUNCTION_NAMES: readonly string[] = ${JSON.stringify(fns.flatMap((f) => [f.name, ...(f.aliases ?? [])]).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())))};
`;
}

function generateFormulaGo(fns) {
  const lines = fns.map((f) => {
    const args = f.args.map((a) => `{Name: ${JSON.stringify(a.name)}, Type: ${JSON.stringify(a.type)}, Optional: ${a.optional === true}, Rest: ${a.rest === true}}`).join(', ');
    return `\t{Name: ${JSON.stringify(f.name)}, Aliases: ${goList(f.aliases ?? [])}, Category: ${JSON.stringify(f.category)}, Args: []ArgSpec{${args}}, Result: ${JSON.stringify(f.result)}, Signature: ${JSON.stringify(signatureOf(f))}},`;
  });
  return `// Code generated by scripts/gen-types.mjs from shared/formula-functions.json. DO NOT EDIT.

package formula

// Manifest lists the functions of the formula language, in the order of shared/formula-functions.json.
var Manifest = []Spec{
${lines.join('\n')}
}
`;
}

// ---------------------------------------------------------------- looks

/** The look files of a folder, in their `order`; the id must match the file name. */
function readLooks(dir, label) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const look = readJson(path.join(dir, f));
      if (typeof look.id !== 'string' || `${look.id}.json` !== f) fail(`${label}/${f}: the id must match the file name`);
      if (typeof look.name !== 'string' || typeof look.order !== 'number') fail(`${label}/${f}: name and order are required`);
      return look;
    })
    .sort((a, b) => a.order - b.order);
}

/**
 * The film looks (shared/looks/*.json, written by `make looks-import`), the retired ones that recipes may still name
 * but the picker does not offer (shared/looks/retired/*.json, same format), and the legacy looks that older
 * recipes still name (shared/looks/legacy/*.json). The editor reads them defensively (looks.ts), so only the shape is
 * checked here. A look's original Lightroom values, the settings it ignored, its overlay and the notes on its film
 * character stay in its file for review; the editor needs only its settings.
 */
function generateLooksTs(dir) {
  const slim = (label) => (look) => {
    if (typeof look.settings !== 'object' || look.settings === null) fail(`${label}/${look.id}.json: settings are required`);
    const { lightroom: _lightroom, ignored: _ignored, overlay: _overlay, adapted: _adapted, notes: _notes, ...rest } = look;
    return rest;
  };
  const looks = readLooks(dir, 'shared/looks').map(slim('shared/looks'));
  const retiredDir = path.join(dir, 'retired');
  const retired = existsSync(retiredDir) ? readLooks(retiredDir, 'shared/looks/retired').map(slim('shared/looks/retired')) : [];
  const legacyDir = path.join(dir, 'legacy');
  const legacy = existsSync(legacyDir) ? readLooks(legacyDir, 'shared/looks/legacy') : [];
  const lines = (xs) => xs.map((x) => `  ${JSON.stringify(x)},`).join('\n');
  return `// Code generated by scripts/gen-types.mjs from shared/looks/*.json, shared/looks/retired/*.json and shared/looks/legacy/*.json. DO NOT EDIT.
// Regenerate with \`make gen\`.

export const LOOK_FILES: unknown[] = [
${lines(looks)}
];

export const RETIRED_LOOK_FILES: unknown[] = [
${lines(retired)}
];

export const LEGACY_LOOK_FILES: unknown[] = [
${lines(legacy)}
];
`;
}

// ---------------------------------------------------------------- main

const manifest = readJson(manifestPath);
const schema = readJson(schemaPath);

const errors = validate(schema, schema, manifest, 'item-types.json');
if (errors.length === 0) errors.push(...checkSemantics(manifest.types));
if (errors.length > 0) fail(`invalid manifest:\n  ${errors.join('\n  ')}`);

mkdirSync(path.dirname(tsOut), { recursive: true });
mkdirSync(path.dirname(goOut), { recursive: true });
writeFileSync(tsOut, generateTs(manifest.types));
writeFileSync(goOut, generateGo(manifest.types));
try {
  execFileSync('gofmt', ['-w', goOut]);
} catch (err) {
  fail(`gofmt failed (is Go installed?): ${err.message}`);
}
if (existsSync(smartPath)) {
  const catalog = readJson(smartPath);
  mkdirSync(path.dirname(smartGoOut), { recursive: true });
  writeFileSync(smartTsOut, generateSmartTs(catalog));
  writeFileSync(smartGoOut, generateSmartGo(catalog));
  try {
    execFileSync('gofmt', ['-w', smartGoOut]);
  } catch (err) {
    fail(`gofmt failed (is Go installed?): ${err.message}`);
  }
}
if (existsSync(formulaPath)) {
  const fns = readJson(formulaPath).functions;
  checkFormulaFunctions(fns);
  mkdirSync(path.dirname(formulaTsOut), { recursive: true });
  mkdirSync(path.dirname(formulaGoOut), { recursive: true });
  writeFileSync(formulaTsOut, generateFormulaTs(fns));
  writeFileSync(formulaGoOut, generateFormulaGo(fns));
  try {
    execFileSync('gofmt', ['-w', formulaGoOut]);
  } catch (err) {
    fail(`gofmt failed (is Go installed?): ${err.message}`);
  }
}
const looksDir = path.join(root, 'shared/looks');
if (existsSync(looksDir)) {
  writeFileSync(path.join(root, 'frontend/src/generated/looks.ts'), generateLooksTs(looksDir));
}
console.log(`gen-types: wrote ${path.relative(root, tsOut)} and ${path.relative(root, goOut)}`);
