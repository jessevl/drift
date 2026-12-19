/**
 * @file markdown.ts
 * @description Turns Markdown into page documents and a folder of Markdown files into a plan of folders and pages: folders stay folders, and a folder with a README.md or index.md (or a file named after it) becomes a page whose subpages are the rest of the folder.
 * Based on planneer@a73f6b2:frontend/src/lib/dataImport.ts (markdownToYoopta, parseFolderFiles)
 *
 * Block ids are numbered, not timestamped, so the same file always gives the same
 * document; a code fence becomes one code block; the strike mark is `strike`;
 * nested list items keep their depth; and the structure is a plan the caller creates through the items store, not
 * records of its own.
 * Used by: MarkdownImportSettings, runImport.
 */

/** A leaf of a block: text plus the marks the editor knows. */
interface Leaf {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
}

interface Element {
  id: string;
  type: string;
  children: Leaf[];
  props: Record<string, unknown>;
}

interface Block {
  id: string;
  type: string;
  meta: { order: number; depth: number };
  value: Element[];
}

/** A page document: its block map. */
export type PageDoc = Record<string, Block>;

const EXTENSIONS = /\.(md|markdown|txt)$/i;
const INDEX_NAMES = new Set(['readme', 'index']);

/** Reads inline Markdown (bold, italic, code, strikethrough, links as "label (address)") into leaves. */
export function parseInline(text: string): Leaf[] {
  const withLinks = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)');
  const leaves: Leaf[] = [];
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|~~[^~]+~~|\*[^*]+\*|_[^_]+_)/g;
  let last = 0;
  for (const match of withLinks.matchAll(pattern)) {
    const at = match.index;
    if (at > last) leaves.push({ text: withLinks.slice(last, at) });
    const token = match[0];
    if (token.startsWith('**') || token.startsWith('__')) leaves.push({ text: token.slice(2, -2), bold: true });
    else if (token.startsWith('~~')) leaves.push({ text: token.slice(2, -2), strike: true });
    else if (token.startsWith('`')) leaves.push({ text: token.slice(1, -1), code: true });
    else leaves.push({ text: token.slice(1, -1), italic: true });
    last = at + token.length;
  }
  if (last < withLinks.length) leaves.push({ text: withLinks.slice(last) });
  return leaves.length > 0 ? leaves : [{ text: withLinks }];
}

interface LineMatcher {
  re: RegExp;
  type: string;
  element: string;
  props?: (m: RegExpMatchArray) => Record<string, unknown>;
}

// Order matters: a to-do item also looks like a bullet.
const LINES: LineMatcher[] = [
  { re: /^###\s+(.+)$/, type: 'HeadingThree', element: 'heading-three' },
  { re: /^##\s+(.+)$/, type: 'HeadingTwo', element: 'heading-two' },
  { re: /^#\s+(.+)$/, type: 'HeadingOne', element: 'heading-one' },
  { re: /^[-*+]\s+\[([ xX])\]\s+(.+)$/, type: 'TodoList', element: 'todo-list', props: (m) => ({ nodeType: 'block', checked: m[1]?.toLowerCase() === 'x' }) },
  { re: /^[-*+]\s+(.+)$/, type: 'BulletedList', element: 'bulleted-list' },
  { re: /^\d+[.)]\s+(.+)$/, type: 'NumberedList', element: 'numbered-list' },
  { re: /^>\s?(.*)$/, type: 'Blockquote', element: 'blockquote' },
];

/** The text a matcher captured: its last group. */
function captured(m: RegExpMatchArray): string {
  return m[m.length - 1] ?? '';
}

/** Converts Markdown to a page document. `title` drops a leading heading that only repeats the page name. */
export function markdownToDoc(markdown: string, title = ''): PageDoc {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const doc: PageDoc = {};
  let order = 0;
  const add = (type: string, element: string, children: Leaf[], props: Record<string, unknown> = { nodeType: 'block' }, depth = 0) => {
    const id = `block-${order + 1}`;
    doc[id] = { id, type, meta: { order, depth }, value: [{ id: `element-${order + 1}`, type: element, children, props }] };
    order += 1;
  };

  let i = 0;
  // A first line "# Title" that repeats the page name is the title, not content.
  const first = lines.findIndex((l) => l.trim() !== '');
  const heading = first >= 0 ? lines[first]?.trim().match(/^#\s+(.+)$/) : null;
  if (first >= 0 && heading && title !== '' && (heading[1] ?? '').trim().toLowerCase() === title.trim().toLowerCase()) i = first + 1;

  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (trimmed === '') {
      i += 1;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim().split(/\s/)[0] ?? '';
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        code.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      add('Code', 'code', [{ text: code.join('\n') }], { nodeType: 'block', language });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      add('Divider', 'divider', [{ text: '' }], { nodeType: 'void' });
      i += 1;
      continue;
    }
    const depth = Math.min(Math.floor((raw.length - raw.trimStart().length) / 2), 4);
    const matcher = LINES.find((l) => l.re.test(trimmed));
    const match = matcher ? trimmed.match(matcher.re) : null;
    if (matcher && match) {
      const isList = matcher.element.endsWith('-list');
      add(matcher.type, matcher.element, parseInline(captured(match)), matcher.props?.(match) ?? { nodeType: 'block' }, isList ? depth : 0);
    } else {
      add('Paragraph', 'paragraph', parseInline(trimmed));
    }
    i += 1;
  }
  return doc;
}

/** A file picked by the user: its path below the picked folder and its text. */
export interface ImportFile {
  path: string;
  text: string;
}

/** What to create: a folder, or a page (with subpages when it has children, which makes it a page folder). */
export type ImportNode =
  | { kind: 'folder'; name: string; children: ImportNode[] }
  | { kind: 'page'; name: string; doc: PageDoc; children: ImportNode[] };

export interface ImportPlan {
  nodes: ImportNode[];
  pages: number;
  folders: number;
  /** Files that are not Markdown, by path. */
  skipped: string[];
}

interface Dir {
  name: string;
  files: Array<{ name: string; text: string }>;
  dirs: Map<string, Dir>;
}

function newDir(name: string): Dir {
  return { name, files: [], dirs: new Map() };
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** A name the server accepts: no slashes or control characters, never empty. */
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what a name must not hold
  const cleaned = name.replace(/[/\\]/g, '-').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'Untitled' : cleaned;
}

function baseName(file: string): string {
  return file.replace(EXTENSIONS, '');
}

function pageOf(file: { name: string; text: string }, name: string): ImportNode {
  return { kind: 'page', name: safeName(name), doc: markdownToDoc(file.text, name), children: [] };
}

/** Builds the nodes of a directory. `inPage` is true below a folder that became a page: everything there is a page too. */
function nodesOf(dir: Dir, inPage: boolean, counts: { pages: number; folders: number }): ImportNode[] {
  const out: ImportNode[] = [];
  for (const file of [...dir.files].sort(byName)) {
    counts.pages += 1;
    out.push(pageOf(file, baseName(file.name)));
  }
  for (const sub of [...dir.dirs.values()].sort(byName)) {
    const node = dirNode(sub, inPage, counts);
    if (node) out.push(node);
  }
  return out;
}

function hasMarkdown(dir: Dir): boolean {
  return dir.files.length > 0 || [...dir.dirs.values()].some(hasMarkdown);
}

/** The index file of a folder: README.md, index.md or a file named like the folder. */
function takeIndex(dir: Dir): { name: string; text: string } | undefined {
  const at = dir.files.findIndex((f) => INDEX_NAMES.has(baseName(f.name).toLowerCase()) || baseName(f.name).toLowerCase() === dir.name.toLowerCase());
  if (at < 0) return undefined;
  const [file] = dir.files.splice(at, 1);
  return file;
}

function dirNode(dir: Dir, inPage: boolean, counts: { pages: number; folders: number }): ImportNode | undefined {
  if (!hasMarkdown(dir)) return undefined;
  const index = takeIndex(dir);
  if (index || inPage) {
    // A folder with an index, or any folder inside such a page: a page whose subpages are the rest.
    counts.pages += 1;
    const children = nodesOf(dir, true, counts);
    return { kind: 'page', name: safeName(dir.name), doc: markdownToDoc(index?.text ?? '', dir.name), children };
  }
  counts.folders += 1;
  return { kind: 'folder', name: safeName(dir.name), children: nodesOf(dir, false, counts) };
}

/** Plans the import of picked files. Paths use "/" and start at the picked folder (or are bare names for loose files). */
export function planMarkdownImport(files: readonly ImportFile[]): ImportPlan {
  const root = newDir('');
  const skipped: string[] = [];
  for (const file of files) {
    if (!EXTENSIONS.test(file.path)) {
      skipped.push(file.path);
      continue;
    }
    const parts = file.path.split('/').filter((p) => p !== '');
    const fileName = parts.pop();
    if (!fileName) continue;
    let dir = root;
    for (const part of parts) {
      let next = dir.dirs.get(part);
      if (!next) {
        next = newDir(part);
        dir.dirs.set(part, next);
      }
      dir = next;
    }
    dir.files.push({ name: fileName, text: file.text });
  }
  const counts = { pages: 0, folders: 0 };
  const nodes = nodesOf(root, false, counts);
  return { nodes, pages: counts.pages, folders: counts.folders, skipped: skipped.sort() };
}
