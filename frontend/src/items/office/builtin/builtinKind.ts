/**
 * @file builtinKind.ts
 * @description Which built-in (in-browser) editor opens a file: by extension, docx, xlsx or pptx. Pure, so the menus, the file view and the tests share one answer. ODF formats and the legacy binary formats (.doc, .xls, .ppt) are not supported by the engines.
 *
 * Used by: officeSupport (the Edit action), BuiltinOfficeEditor (which pane to load).
 */

export type BuiltinKind = 'docx' | 'xlsx' | 'pptx';

const KINDS: ReadonlySet<string> = new Set<BuiltinKind>(['docx', 'xlsx', 'pptx']);

/** The editor for a lower-case extension without the dot, or null when no built-in editor opens it. */
export function builtinKindOfExtension(extension: string): BuiltinKind | null {
  return KINDS.has(extension) ? (extension as BuiltinKind) : null;
}
