/**
 * @file PageSurface.tsx
 * @description The page editor on a real page, joined to the page around it: it saves
 * through the document hook's save (usePageSave), applies documents from other devices as operations on the blocks they changed
 * (remote.ts; typing wins), publishes the page's headings to the outline rail and this person's caret to others
 * (DocumentSource, RemoteCursors), opens the AI menu over its selection (AiPagePanel with the slate AI host), puts the caret in the
 * page when it was opened to be written in and at the start of the body after the title's Enter (usePageFocus), and a click under
 * the last block (or on the stage below it) puts it in an empty last line, and Ctrl+End / Ctrl+Home from the page body or the Pages
 * tree jump to its ends (useStageInput); the caret stays clear of the chrome floating over the page's foot (useCaretInView). `readOnly` (a version previewed, SnapshotPage) draws the page with none of the editing
 * chrome: no slash menu, handles, format bar, AI menu, cursors, placeholder or trailing space, and nothing is saved. The
 * empty line's hint is PageChrome's (LinePlaceholder). The text tools (format bar, links and their card, the `@`/`[[` and `#` pickers, paste, text keys) come from useTextChrome.
 * The insert and move chrome (the slash menu, the block handles and menu, drag and drop, block selection, the phone bar) is PageChrome's.
 * Blocks in columns (`__rowLayout`) are drawn in their columns and the layout follows the edits (columns/: useColumns, columnStore).
 * Removing the last embed of an item offers "Delete file too" when nothing else references it (embedRemoval).
 * Used by: PageEditor.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Node, type Descendant, type Operation } from 'slate';
import { ReactEditor } from 'slate-react';
import { AiPagePanel } from '@/editor/ai/AiPagePanel';
import type { DocumentSource } from '@/editor/documentSource';
import { PageEditorProvider } from '@/editor/PageEditorContext';
import { usePublishOutline } from '@/editor/outline/outlineStore';
import { RemoteCursors } from '@/editor/presence/RemoteCursors';
import { useCaretInView } from '@/editor/setup/useCaretInView';
import { baseName } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { blockMapToSlate, slateToBlockMap, type BlockMap } from './adapter';
import { slateAiHost } from './aiHost';
import { withBlockRange } from './ui/aiBlockRange';
import { PageChrome } from './ui/PageChrome';
import { BlockEditor } from './BlockEditor';
import { createBlockEditor } from './createBlockEditor';
import { useEmbedRemovalOffer } from './embedRemoval';
import { PageHostLayer } from './pageHost';
import { readPageDoc } from './pageDoc';
import { extractRowLayout } from '@/editor/columns/rowLayout';
import { useColumns } from './columns/useColumns';
import { applyRemote } from './remote';
import { listenForSoftEnter } from './softEnter';
import { isBlockElement } from './types';
import { usePageSave } from './usePageSave';
import { usePageFocus } from './usePageFocus';
import { lastLine, useStageInput } from './useStageInput';
import { useTextChrome } from './text/useTextChrome';

interface Props {
  itemId: string;
  /** The document to open (a leading title already taken out). */
  initial: BlockMap;
  /** The document as stored, when it differs from `initial` (a leading title was taken out): it is saved shortened once. */
  stored: BlockMap | null;
  onSave: (content: Record<string, unknown>) => void;
  /** Lets the page hand over documents that other devices changed. */
  registerRemote: (apply: ((doc: string) => void) | null) => void;
  /** Shown, not edited: no editing chrome, no saves, no outline or cursors published. */
  readOnly?: boolean;
}

/** The document a read-only page publishes to the outline: none. */
const NO_DOCUMENT: DocumentSource = { read: () => ({}), subscribe: () => () => undefined };

/** A page that is one empty paragraph (a new page): it shows its hint while the caret is still in the title. */
function isEmptyPage(nodes: readonly Descendant[]): boolean {
  const [only, ...rest] = nodes;
  return rest.length === 0 && isBlockElement(only) && only.blockType === 'Paragraph' && Node.string(only) === '';
}

export function PageSurface({ itemId, initial, stored, onSave, registerRemote, readOnly = false }: Props) {
  const [editor] = useState(() => createBlockEditor());
  const [page] = useState(() => blockMapToSlate(initial));
  const sidecarRef = useRef(page.sidecar);
  const areaRef = useRef<HTMLDivElement>(null);
  // The operations a document from another device made: a change made only of them is not an edit to save.
  const remoteOps = useRef(new WeakSet<Operation>());
  const save = usePageSave(editor, onSave, stored ?? initial, sidecarRef);
  const columns = useColumns(editor, page.nodes, sidecarRef, save.changed);
  useEmbedRemovalOffer(editor, itemId, readOnly);

  // The page's document for the outline and the cursors: the block map, and a call after each change.
  const [source] = useState<DocumentSource & { notify: () => void }>(() => {
    const listeners = new Set<() => void>();
    return {
      read: () => slateToBlockMap(editor.children),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      notify: () => listeners.forEach((listener) => listener()),
    };
  });
  // A read-only page (a version previewed) publishes no outline: the rail's jumps are the live page's.
  usePublishOutline(readOnly ? NO_DOCUMENT : source, itemId);
  const [aiHost] = useState(() => withBlockRange(slateAiHost(editor, () => ReactEditor.isReadOnly(editor)), editor));
  // The format bar, links and their card, the `#` and `@` pickers and the text keys (text/useTextChrome).
  const text = useTextChrome({ editor, itemId, areaRef, readOnly, aiHost });
  const [empty, setEmpty] = useState(() => isEmptyPage(page.nodes));

  // A document shortened on open (its leading title taken out) is saved so once.
  useEffect(() => {
    if (stored && !readOnly) save.saveNow();
    // Once, for the document the editor opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onValueChange = useCallback(() => {
    const remote = editor.operations.every((op) => remoteOps.current.has(op));
    columns.track(remote);
    if (!remote && !readOnly) save.changed();
    setEmpty(isEmptyPage(editor.children));
    source.notify();
  }, [editor, source, save, columns, readOnly]);

  // === Documents from other devices ===
  useEffect(() => {
    registerRemote((text) => {
      // Typing wins: an edit not handed over yet would be rolled back by this document; the document hook delivers the merge after the save.
      if (save.pending()) return;
      try {
        const name = baseName(useItemsStore.getState().byId[itemId] ?? { name: '', type: 'page' });
        const { doc } = readPageDoc(text, name);
        const incoming = blockMapToSlate(doc);
        const before = editor.operations.length;
        applyRemote(editor, incoming.nodes);
        for (const op of editor.operations.slice(before)) remoteOps.current.add(op);
        sidecarRef.current = incoming.sidecar;
        columns.load(extractRowLayout(incoming.sidecar));
        save.rebase(doc);
      } catch (error) {
        console.error('[PageEditor] Could not apply a changed document', error);
      }
    });
    return () => registerRemote(null);
  }, [editor, itemId, registerRemote, save, columns]);

  // The caret on open ("Open today", the journal's arrows) and after the title's Enter.
  usePageFocus(editor, itemId, readOnly);
  // A click under the last block, and the edge keys from the page body or the Pages tree.
  useStageInput(editor, itemId, areaRef, readOnly);
  // The caret and the line being typed stay clear of the chrome floating over the page.
  useCaretInView(areaRef, !readOnly);
  // A phone keyboard's Enter that comes with no Enter key goes the way of the key (softEnter).
  useEffect(() => (readOnly || !areaRef.current ? undefined : listenForSoftEnter(areaRef.current, editor)), [editor, readOnly]);

  return (
    <>
      <div ref={areaRef} data-testid="page-editor-surface" data-empty-page={!readOnly && empty ? 'true' : undefined} className="relative min-h-[var(--editor-min,160px)] py-6" onKeyDownCapture={text.onKeyDownCapture} onClick={text.onClick} onPasteCapture={text.onPasteCapture}>
        {!readOnly && <RemoteCursors itemId={itemId} source={source} areaRef={areaRef} />}
        <PageEditorProvider pageId={itemId}>
          <BlockEditor editor={editor} initialValue={page.nodes} onValueChange={onValueChange} readOnly={readOnly} testId="page-editor">
            {text.chrome}
            {!readOnly && (
              <>
                <AiPagePanel host={aiHost} />
                <PageChrome editor={editor} areaRef={areaRef} ai={aiHost} />
                <PageHostLayer pageId={itemId} />
              </>
            )}
          </BlockEditor>
        </PageEditorProvider>
      </div>
      {!readOnly && <div data-testid="page-editor-trailing-space" className="min-h-[var(--editor-tail,120px)] cursor-text" onClick={() => lastLine(editor)} />}
    </>
  );
}
