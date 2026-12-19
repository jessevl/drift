/**
 * @file TextEditor.tsx
 * @description The editor of text, code and Markdown files in the file view: an editable CodeMirror 6 with history, line numbers and Cmd/Ctrl+S. Saving adds a new version against the version the editor opened; when someone saved since, a dialog offers "Save as copy" or "Overwrite". Unsaved changes are protected by the navigation blocker.
 *
 * Used by: the file view (FileViewerFrame).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Button, Modal, Text, toastError, toastSuccess } from '@frameer/components';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { fetchFileContent } from '@/api/previewApi';
import { hrefOf } from '@/items/hrefs';
import { useNavigationBlockerStore } from '@frameer/stores';
import type { Item } from '../types';
import { codeHighlight, codeTheme, languageFor } from '../preview/viewers/codeTheme';
import { ViewerLoading, ViewerMessage } from '../preview/viewers/shared';
import type { FileSource } from '../preview/useFileSource';
import { saveTextFile, type SaveMode } from './saveFile';

interface TextEditorProps {
  item: Item;
  source: FileSource;
}

export function TextEditor({ item, source }: TextEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef('');
  const opened = useRef(source.version);
  const router = useRouter();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const blockerKey = `file-editor:${item.id}`;

  useEffect(() => {
    const abort = new AbortController();
    fetch(source.url, { signal: abort.signal })
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body) => {
        saved.current = body;
        opened.current = source.version;
        setText(body);
      })
      .catch(() => !abort.signal.aborted && setFailed(true));
    return () => abort.abort();
  }, [source.url, source.version]);

  useEffect(() => {
    useNavigationBlockerStore.getState().setDirty(blockerKey, dirty);
    return () => useNavigationBlockerStore.getState().clearDirty(blockerKey);
  }, [dirty, blockerKey]);

  const save = useCallback(
    async (mode: SaveMode) => {
      const current = view.current;
      if (!current || saving) return;
      const body = current.state.doc.toString();
      setSaving(true);
      const outcome = await saveTextFile(item, body, mode, opened.current);
      setSaving(false);
      if (outcome.status === 'conflict') {
        setConflict(true);
        return;
      }
      if (outcome.status === 'error') {
        toastError(outcome.message);
        return;
      }
      setConflict(false);
      saved.current = body;
      setDirty(false);
      if (mode === 'copy') {
        toastSuccess(`Saved as ${outcome.name}`);
        useNavigationBlockerStore.getState().clearDirty(blockerKey);
        router.history.push(hrefOf({ id: outcome.item, type: 'file' }));
        return;
      }
      // The new version becomes the one later saves are checked against.
      try {
        opened.current = (await fetchFileContent(item.id)).version;
      } catch {
        // The next save will report a conflict if this device lost track of the version.
      }
      toastSuccess('Saved');
    },
    [item, saving, router, blockerKey],
  );
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  const ready = text !== null;
  useEffect(() => {
    const parent = host.current;
    if (!parent || text === null) return;
    let live = true;
    void languageFor(item.name).then((language) => {
      if (!live) return;
      const editor = new EditorView({
        parent,
        state: EditorState.create({
          doc: text,
          extensions: [
            lineNumbers(),
            history(),
            EditorView.lineWrapping,
            keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (void saveRef.current('version'), true) }, ...defaultKeymap, ...historyKeymap]),
            syntaxHighlighting(codeHighlight),
            codeTheme,
            EditorView.theme({ '.cm-content': { caretColor: 'var(--ink)' } }),
            EditorView.contentAttributes.of({ 'aria-label': `Edit ${item.name}`, 'aria-multiline': 'true' }),
            EditorView.updateListener.of((update) => {
              if (update.docChanged) setDirty(update.state.doc.toString() !== saved.current);
            }),
            ...(language ? [language] : []),
          ],
        }),
      });
      view.current = editor;
    });
    return () => {
      live = false;
      view.current?.destroy();
      view.current = null;
    };
    // The editor is created once per loaded text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, item.name]);

  if (failed) return <ViewerMessage source={source}>This file can’t be opened for editing.</ViewerMessage>;
  if (text === null) return <ViewerLoading />;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="text-editor">
      <div className="flex flex-none items-center gap-3 px-1 pb-2">
        <p role="status" aria-live="polite" className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink-2)]" data-testid="editor-status">
          {saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'All changes saved'}
        </p>
        <Button variant="primary" size="sm" disabled={!dirty || saving} onClick={() => void save('version')}>
          Save
        </Button>
      </div>
      {/* Blank space below the last line is still the editor: a click there puts the caret in it instead of leaving focus on the dialog, where Space would close Quick Look. */}
      <div
        ref={host}
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          view.current?.focus();
        }}
        className="min-h-0 flex-1 overflow-auto rounded-[6px] bg-[var(--paper)] px-1 py-2"
      />
      <Modal
        isOpen={conflict}
        onClose={() => setConflict(false)}
        title="This file changed"
        size="sm"
        mobileFullScreen={false}
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setConflict(false)}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={() => void save('copy')}>
              Save as copy
            </Button>
            <Button variant="primary" onClick={() => void save('overwrite')}>
              Overwrite
            </Button>
          </div>
        }
      >
        <Text>Someone saved a newer version since you opened {item.name}. Save yours as a copy next to it, or overwrite it with a new version made from your text.</Text>
      </Modal>
    </div>
  );
}
