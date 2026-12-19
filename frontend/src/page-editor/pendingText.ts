/**
 * @file pendingText.ts
 * @description Text typed on Android that Slate holds back. On Android, slate-react keeps what the keyboard types (a word being
 * composed, letters typed in quick succession) as pending text diffs and applies them to the document a moment later; until then the
 * text is on screen but not in `editor.children`, and Slate has not reported a change. A page left in that moment (another address,
 * a reload, the tab closed) saved the document without the last word. The save hand-over reads the document with the pending diffs
 * applied to a copy (the editor itself is not changed; Slate applies them as usual), and counts pending text as a change.
 * A pending action (an Enter Slate has not run yet) is not covered: it is applied within a frame and never spans a composed word.
 * Used by: usePageSave.
 */
import { Text, type Descendant, type Editor } from 'slate';
import { applyStringDiff, EDITOR_TO_PENDING_DIFFS, type StringDiff } from 'slate-dom';

/** Whether Slate holds typed text it has not applied to the document yet. */
export function hasPendingText(editor: Editor): boolean {
  return (EDITOR_TO_PENDING_DIFFS.get(editor)?.length ?? 0) > 0;
}

/** The document as on screen: `editor.children` with Slate's pending text diffs applied to a copy (the same array when none). */
export function withPendingText(editor: Editor): Descendant[] {
  const diffs = EDITOR_TO_PENDING_DIFFS.get(editor);
  if (!diffs?.length) return editor.children;
  return diffs.reduce((nodes, { path, diff }) => applyAt(nodes, path, diff), editor.children);
}

/** A copy of `nodes` with the text at `path` changed by `diff`; only the nodes along the path are copied. */
function applyAt(nodes: Descendant[], path: readonly number[], diff: StringDiff): Descendant[] {
  const [index, ...rest] = path;
  const node = index === undefined ? undefined : nodes[index];
  if (index === undefined || !node) return nodes;
  const copy = nodes.slice();
  if (rest.length === 0) {
    if (!Text.isText(node)) return nodes;
    copy[index] = { ...node, text: applyStringDiff(node.text, diff) };
  } else {
    if (Text.isText(node)) return nodes;
    copy[index] = { ...node, children: applyAt(node.children, rest, diff) };
  }
  return copy;
}
