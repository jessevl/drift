/**
 * @file markdownRender.ts
 * @description Markdown to safe HTML for the viewer: `marked` (GitHub-flavored, so task lists become read-only checkboxes), footnotes (`[^id]` references and `[^id]: text` definitions, which marked lacks), and DOMPurify so that HTML inside a Markdown file cannot run. Also the helpers that point relative image links at files in the same folder or below and above it.
 * Used by: MarkdownViewer.
 */

interface Footnote {
  id: string;
  text: string;
}

const DEFINITION = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const FENCE = /^\s*(```|~~~)/;

/** A DOM-safe id fragment for a footnote label. */
const slug = (label: string): string => label.replace(/[^A-Za-z0-9_-]/g, '-');

/** Splits footnote definitions off the text. Fenced code is left alone; indented lines continue a definition. */
function splitFootnotes(text: string): { body: string; defs: Map<string, string> } {
  const lines = text.split('\n');
  const defs = new Map<string, string>();
  const kept: string[] = [];
  let fenced = false;
  let current: string | null = null;
  for (const line of lines) {
    if (FENCE.test(line)) fenced = !fenced;
    const match = fenced ? null : DEFINITION.exec(line);
    if (match) {
      current = match[1] ?? '';
      defs.set(current, match[2] ?? '');
    } else if (current !== null && !fenced && /^(\s{2,}|\t)\S/.test(line)) {
      defs.set(current, `${defs.get(current) ?? ''} ${line.trim()}`);
    } else {
      current = null;
      kept.push(line);
    }
  }
  return { body: kept.join('\n'), defs };
}

/** Replaces `[^id]` references outside code with numbered superscript links; returns the footnotes in order of first use. */
function numberReferences(body: string, defs: Map<string, string>): { text: string; used: Footnote[] } {
  const used: Footnote[] = [];
  const lines = body.split('\n');
  let fenced = false;
  const out = lines.map((line) => {
    if (FENCE.test(line)) fenced = !fenced;
    if (fenced) return line;
    // Inline code spans are kept as they are.
    return line
      .split(/(`+[^`]*`+)/)
      .map((part, index) =>
        index % 2 === 1
          ? part
          : part.replace(/\[\^([^\]\s]+)\]/g, (whole, id: string) => {
              const text = defs.get(id);
              if (text === undefined) return whole;
              let n = used.findIndex((f) => f.id === id) + 1;
              if (n === 0) n = used.push({ id, text });
              return `<sup class="fnref"><a href="#fn-${slug(id)}" id="fnref-${slug(id)}">${n}</a></sup>`;
            }),
      )
      .join('');
  });
  return { text: out.join('\n'), used };
}

/** Renders Markdown to HTML that is safe to insert. Both libraries load on first use. */
export async function renderMarkdown(text: string): Promise<string> {
  const [{ marked }, { default: DOMPurify }] = await Promise.all([import('marked'), import('dompurify')]);
  const { body, defs } = splitFootnotes(text);
  const { text: numbered, used } = numberReferences(body, defs);
  let html = marked.parse(numbered, { async: false, gfm: true });
  if (used.length > 0) {
    const items = used
      .map((note) => `<li id="fn-${slug(note.id)}">${marked.parseInline(note.text, { async: false, gfm: true })} <a href="#fnref-${slug(note.id)}" aria-label="Back to the text">↩</a></li>`)
      .join('');
    html += `<section class="footnotes"><hr><ol>${items}</ol></section>`;
  }
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'iframe'], FORBID_ATTR: ['style'] });
}

/** Whether an image source is a path relative to the file (no scheme, not rooted, not an anchor). */
function isRelative(src: string): boolean {
  return src !== '' && !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(src);
}

/** A relative source as folder steps: `up` levels above the file's folder, then folder names, then the file name last. */
export interface RelativePath {
  up: number;
  segments: string[];
}

/**
 * Where a relative image source points: `a.png`, `./a.png`, `sub/a.png` and `../a.png` resolve against the file's folder.
 * Null for absolute or external sources and for sources that name no file. Whether the path stays inside the workspace
 * is for the folder tree to say (a `..` above the root finds nothing).
 */
export function relativePathOf(src: string): RelativePath | null {
  if (!isRelative(src)) return null;
  let clean = src.split(/[?#]/)[0] ?? '';
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Not valid percent-encoding: take the text as written.
  }
  let up = 0;
  const segments: string[] = [];
  for (const part of clean.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') segments.push(part);
    else if (segments.length > 0) segments.pop();
    else up++;
  }
  const last = clean.split('/').pop();
  if (segments.length === 0 || last === '' || last === '.' || last === '..') return null;
  return { up, segments };
}

/** The distinct relative image sources of sanitized HTML. */
export function relativeImageSources(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const found = new Set<string>();
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (isRelative(src)) found.add(src);
  }
  return [...found];
}

/**
 * Points relative images at their resolved URLs. A relative source with no URL (yet, or because the file is not there) loses its
 * `src`, so the browser does not request it from the app's own address.
 */
export function rewriteImages(html: string, urls: ReadonlyMap<string, string>): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (!isRelative(src)) continue;
    const url = urls.get(src);
    if (url) img.setAttribute('src', url);
    else img.removeAttribute('src');
  }
  return doc.body.innerHTML;
}
