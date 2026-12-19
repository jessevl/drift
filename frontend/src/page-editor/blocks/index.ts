/**
 * @file index.ts
 * @description The registry of block types of the page. Every block type the kernel knows is one entry of `BLOCK_TYPES`,
 * declared in a module of its own (or of its family) in this folder. A stored block whose type is not registered, or whose value a
 * text type cannot edit, is an opaque void block that keeps its stored value untouched.
 *
 * The contract (types in `contract.ts`). A block type module exports a `BlockTypeDef`:
 * - `type`: the stored block type (`HeadingOne`), unique; `element`: the element type its value holds (`heading-one`), unique among
 *   text types (the normaliser maps a pasted element back to its block by it).
 * - `kind: 'text'`: the value is one element the caret edits. It gives `defaultProps()` (the props a fresh element starts with, the
 *   shape Yoopta's plugin writes) and `Render` (draws the element; the wrapper with `data-yoopta-block-id`, the depth indent and
 *   the list counters is the kernel's). Optional: `fromStored` / `toStored` when the value is not the Slate children 1:1
 *   (`fromStored` returning null keeps the block void); `continues` (Enter at the start opens an empty line of the same type above);
 *   `counts` (numbered); `rewritable` (the AI menu may rewrite it); `outlineLevel` (the page outline).
 * - `kind: 'void'`: the caret steps over the block as a whole and its value is kept untouched. It gives `emptyValue()` (a fresh
 *   block's stored value) and `Render` (drawn inside the kernel's non-editable shell, outlined when selected). Enter on it opens a
 *   paragraph below and Backspace removes it, unless its `keys` say otherwise.
 * - `kind: 'nested'`: the value is one element holding elements whose innermost ones hold text (a table's rows of cells). It gives
 *   `emptyValue()`, `fromStored` (null keeps the block void), `elements` (a view per element type) and `normalize` (keeps its shape,
 *   in place of the kernel's one-element rule); its value is the Slate children as they are. Turn into, the AI menu and the
 *   Markdown shortcuts leave it alone.
 * - `extend` (optional, any kind): overrides of the editor's own methods, applied over the kernel's and the text layer's
 *   (`withBlockTypes`), for what the type does with keys and the clipboard inside it.
 * - `keys` (optional): `enter`, `afterSplit`, `backspaceAtStart`, `tab`, only where the block differs from a paragraph. A hook gets a
 *   `KeyContext` (the block, its path, its trimmed text, whether the caret is at its start or end, and `setType` / `setDepth`) and
 *   returns true when it handled the key; `keydown` gets the navigation and shortcut keys pressed inside the block ahead of the
 *   page's own (`blockTypeKey`). Shared behaviours are in `behaviours.ts`.
 * - `shortcuts` (optional): `space` (a pattern for the text before the caret when Space is typed in a paragraph) and `enter` (a
 *   pattern for a paragraph's whole text on Enter, with `propsOf` for the new element's props). A void type's Enter shortcut puts
 *   the block above the emptied line.
 * - `slash` (optional): the slash menu's entry: title, description, group, an icon key and the aliases the menu matches; and
 *   `run` when choosing it does more than make the block (opens a picker or a file chooser first; see `SlashRunContext`). A type
 *   may offer several entries (an embed: "Embed existing…", "Database", "Smart folder", "New whiteboard here"), each with its own
 *   `run`; an entry with `available` returning false is left out of the menu.
 *
 * Adding a block type: write its module here and add it to `BLOCK_TYPES` below; nothing else in the kernel changes. Its order in
 * the list is the order shortcuts are tried and slash entries are listed within their group.
 * Used by: the kernel (adapter, withBlocks, commands, render) and the AI and outline bridges of page-editor.
 */
import type { ComponentType } from 'react';
import type { Editor } from 'slate';
import type { ReactEditor } from 'slate-react';
import type { BlockTypeDef, NestedBlockDef, SlashAt, SlashEntry, TextBlockDef, TextRenderProps } from './contract';
import { code } from './code';
import { divider } from './divider';
import { itemEmbed } from './embed';
import { image } from './image/image';
import { bookmark, internalLink } from './links';
import { headingOne, headingThree, headingTwo } from './headings';
import { bulletedList, numberedList, todoList } from './lists';
import { callout } from './callout';
import { tableOfContents } from './tableOfContents';
import { table } from './table/table';
import { blockquote, paragraph } from './text';
import { toggle } from './toggle';

export const BLOCK_TYPES: readonly BlockTypeDef[] = [
  paragraph,
  headingOne,
  headingTwo,
  headingThree,
  bulletedList,
  numberedList,
  todoList,
  blockquote,
  callout,
  code,
  toggle,
  divider,
  table,
  tableOfContents,
  image,
  bookmark,
  internalLink,
  itemEmbed,
];

const byType = new Map(BLOCK_TYPES.map((def) => [def.type, def]));
const textByElement = new Map(BLOCK_TYPES.flatMap((def) => (def.kind === 'text' ? [[def.element, def] as const] : [])));
const nestedByElement = new Map(BLOCK_TYPES.flatMap((def) => (def.kind === 'nested' ? [[def.element, def] as const] : [])));
const nestedViews = new Map(BLOCK_TYPES.flatMap((def) => (def.kind === 'nested' ? Object.entries(def.elements).map(([element, Render]) => [element, { Render }] as const) : [])));

/** The registered type of a stored block type, if any. */
export function blockDef(type: string): BlockTypeDef | undefined {
  return byType.get(type);
}

/** A type's main slash entry (the first, when it has several): the one the block menu and the phone bar use. */
export function mainSlashEntry(type: string): SlashEntry | undefined {
  return [byType.get(type)?.slash ?? []].flat()[0];
}

/** The registered text type of a stored block type, if it is one. */
export function textDef(type: string): TextBlockDef | undefined {
  const def = byType.get(type);
  return def?.kind === 'text' ? def : undefined;
}

/** The registered nested type of a stored block type (a table), if it is one. */
export function nestedDef(type: string): NestedBlockDef | undefined {
  const def = byType.get(type);
  return def?.kind === 'nested' ? def : undefined;
}

/** The nested type whose value is an element of `element` (`table`). */
export function nestedDefOfElement(element: string): NestedBlockDef | undefined {
  return nestedByElement.get(element);
}

/** The view of an element inside a nested block (a table's rows and cells), by its element type. */
export function nestedElementView(element: string): { Render: ComponentType<TextRenderProps> } | undefined {
  return nestedViews.get(element);
}

/** Applies every type's `extend` to a page editor: their overrides decide first and hand everything else on. */
export function withBlockTypes<T extends Editor & ReactEditor>(editor: T): T {
  for (const def of BLOCK_TYPES) def.extend?.(editor);
  return editor;
}

/** The text type whose value holds elements of `element`. */
export function textDefOfElement(element: string): TextBlockDef | undefined {
  return textByElement.get(element);
}

/**
 * The slash menu's entries, by group in the menu's order (Text, Lists, Blocks, Media, Embeds), registry order within a group. `key`
 * tells entries apart: the type for a type's first entry (the key the recent list has always held), type and title for the others.
 * `extra`: entries that make no block type of their own (the layout's "Columns"), after the registry's in their group, keyed by
 * their `type`. `at`: the block the menu was opened in, for the entries' `available`.
 */
export function slashEntries(at?: SlashAt, extra: ReadonlyArray<SlashEntry & { type: string }> = []): Array<SlashEntry & { type: string; key: string }> {
  const groups: ReadonlyArray<SlashEntry['group']> = ['Text', 'Lists', 'Blocks', 'Media', 'Embeds'];
  const entries = [
    ...BLOCK_TYPES.flatMap((def) => [def.slash ?? []].flat().map((entry, index) => ({ ...entry, type: def.type, key: index === 0 ? def.type : `${def.type}:${entry.title}` }))),
    ...extra.map((entry) => ({ ...entry, key: entry.type })),
  ].filter((entry) => entry.available?.(at) ?? true);
  return entries.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group));
}
