/**
 * @file codeTheme.ts
 * @description How code looks in CodeMirror, shared by the read-only text viewer, the text editor and the version comparison: a highlight style and theme from the Drift tokens, and the language support loaded per file extension.
 * Used by: TextViewer, the text editor, the version compare dialog.
 */
import { type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, StreamLanguage } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { languageKeyFor } from './languageMap';

/** Syntax is told apart by weight and tone, not by hue: the tokens have no code palette, and coral is reserved for actions. */
export const codeHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.tagName, tags.heading], color: 'var(--ink)', fontWeight: '700' },
  { tag: [tags.string, tags.special(tags.string), tags.number, tags.bool, tags.null], color: 'var(--ink-2)' },
  { tag: [tags.atom, tags.escape, tags.regexp, tags.url, tags.attributeName, tags.inserted], color: 'var(--ink)' },
  { tag: tags.deleted, color: 'var(--ink-2)', textDecoration: 'line-through' },
  { tag: [tags.comment, tags.meta], color: 'var(--ink-2)', fontStyle: 'italic' },
  { tag: [tags.propertyName, tags.definition(tags.variableName), tags.typeName, tags.className], color: 'var(--ink)', fontWeight: '600' },
]);

export const codeTheme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--ink)', fontSize: '12.5px', height: '100%' },
  '.cm-scroller': { fontFamily: 'var(--font-mono, "Geist Mono Variable", ui-monospace, monospace)', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--ink-3)', border: 'none' },
  '&.cm-focused': { outline: '2px solid var(--coral-line)' },
  '.cm-content': { caretColor: 'transparent' },
});

/** A legacy (stream) mode as a language; its module is its own chunk. */
async function legacy(load: () => Promise<Record<string, unknown>>, name: string): Promise<Extension> {
  const mode = await load();
  return StreamLanguage.define(mode[name] as Parameters<typeof StreamLanguage.define>[0]);
}

/** Loads the language support for a file name, or null for plain text. Each language is its own small chunk. */
export async function languageFor(name: string): Promise<Extension | null> {
  switch (languageKeyFor(name)) {
    case 'json':
      return (await import('@codemirror/lang-json')).json();
    case 'js':
      return (await import('@codemirror/lang-javascript')).javascript();
    case 'jsx':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true });
    case 'ts':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true });
    case 'tsx':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true });
    case 'css':
      return (await import('@codemirror/lang-css')).css();
    case 'sass':
      return (await import('@codemirror/lang-sass')).sass();
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'xml':
      return (await import('@codemirror/lang-xml')).xml();
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'markdown':
      return (await import('@codemirror/lang-markdown')).markdown();
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust();
    case 'go':
      return (await import('@codemirror/lang-go')).go();
    case 'java':
      return (await import('@codemirror/lang-java')).java();
    case 'cpp':
      return (await import('@codemirror/lang-cpp')).cpp();
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql();
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml();
    case 'php':
      return (await import('@codemirror/lang-php')).php();
    case 'csharp':
      return legacy(() => import('@codemirror/legacy-modes/mode/clike'), 'csharp');
    case 'kotlin':
      return legacy(() => import('@codemirror/legacy-modes/mode/clike'), 'kotlin');
    case 'scala':
      return legacy(() => import('@codemirror/legacy-modes/mode/clike'), 'scala');
    case 'shell':
      return legacy(() => import('@codemirror/legacy-modes/mode/shell'), 'shell');
    case 'toml':
      return legacy(() => import('@codemirror/legacy-modes/mode/toml'), 'toml');
    case 'dockerfile':
      return legacy(() => import('@codemirror/legacy-modes/mode/dockerfile'), 'dockerFile');
    case 'ruby':
      return legacy(() => import('@codemirror/legacy-modes/mode/ruby'), 'ruby');
    case 'swift':
      return legacy(() => import('@codemirror/legacy-modes/mode/swift'), 'swift');
    case 'lua':
      return legacy(() => import('@codemirror/legacy-modes/mode/lua'), 'lua');
    case 'diff':
      return legacy(() => import('@codemirror/legacy-modes/mode/diff'), 'diff');
    default:
      return null;
  }
}
