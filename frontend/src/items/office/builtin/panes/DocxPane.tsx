/**
 * @file DocxPane.tsx
 * @description The BetterOffice Word editor in Drift's stage: fonts from the own origin, theme from the app, saves and changes reported through the pane contract. The editor's own toolbar is off; Drift's tool row (DocxTools), the table, picture and link pills (DocxTablePill, DocxPicturePill, DocxLinkPill), the find card (DocxFind), the text's right-click menu (DocxContextMenu), the side panel's Outline and Comments (DocxSidePanel) and the bar's mode dropdown (DocxModeMenu) drive its command store instead, portalled into the slots the stage gives.
 *
 * Loaded on demand with the rest of the built-in editor; none of it is in the entry chunk.
 * Used by: BuiltinOfficeEditor.
 */
import { DocxEditor, configureDefaultFonts, type DocxEditorRef } from '@betteroffice/docx-react';
import '@betteroffice/docx-react/styles.css';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { selfHostFonts } from '../fonts';
import { DocxFind } from '../tools/DocxFind';
import { DocxModeMenu } from '../tools/DocxModeMenu';
import { DocxSidePanel } from '../tools/DocxSidePanel';
import { DocxPicturePill } from '../tools/DocxPicturePill';
import { DocxLinkPill } from '../tools/LinkTool';
import { DocxTablePill } from '../tools/DocxTablePill';
import { DocxContextMenu } from '../tools/DocxContextMenu';
import { DocxTools } from '../tools/DocxTools';
import type { PaneProps } from './paneTypes';
import type { DocxStore } from '../boContract';

selfHostFonts();
configureDefaultFonts({ load: () => import('@betteroffice/fonts') });

export function DocxPane({ bytes, fileName, readOnly, dark, slots, onReady, onChange, onSaveRequest, onError }: PaneProps) {
  const source = useMemo(() => bytes.slice(), [bytes]);
  const latestVersion = useRef<string | null>(null);
  const [store, setStore] = useState<DocxStore | null>(null);
  const [editor, setEditor] = useState<DocxEditorRef | null>(null);
  const focusRef = useRef<() => void>(() => undefined);
  // The side panel's pages re-read the document after each change.
  const listeners = useRef(new Set<() => void>());
  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);
  const refocus = useCallback(() => focusRef.current(), []);
  // More tools' Ruler; off at first, as in the design.
  const [ruler, setRuler] = useState(false);
  const toggleRuler = useCallback(() => setRuler((on) => !on), []);
  return (
    <>
      <DocxEditor
        documentBuffer={source}
        fileName={fileName}
        readOnly={readOnly}
        // Left uncontrolled while editing: a controlled mode turns the editor's own mode command off, and the bar's dropdown uses it.
        mode={readOnly ? 'viewing' : undefined}
        colorMode={dark ? 'dark' : 'light'}
        toolbar={null}
        showRuler={ruler}
        rulerUnit="cm"
        // Drift's find card (DocxFind) answers Ctrl/Cmd+F and +H.
        disableFindReplaceShortcuts
        downloadOnSave={false}
        onSaveRequest={() => {
          onSaveRequest();
          return false;
        }}
        onDocumentChange={(change) => {
          latestVersion.current = change.version;
          onChange(change.version);
          for (const listener of listeners.current) listener();
        }}
        onError={onError}
        onReady={(api) => {
          setStore(api.commands);
          setEditor(api);
          focusRef.current = () => api.focus();
          onReady({
            save: async () => {
              // The docx API reports no version beside its change events; the worker exports after the flushed input it has
              // already reported, so the last version reported when the bytes arrive is the one they hold.
              await api.flushPendingInput();
              const out = await api.save();
              if (!out) throw new Error('The document could not be exported');
              return { bytes: new Uint8Array(out), version: latestVersion.current };
            },
          });
        }}
      />
      <DocxFind api={editor} refocus={refocus} />
      <DocxContextMenu store={store} api={editor} editable={!readOnly} />
      <DocxSidePanel api={editor} store={store} subscribe={subscribe} />
      {readOnly ? null : <DocxTablePill store={store} refocus={refocus} />}
      {readOnly ? null : <DocxPicturePill store={store} api={editor} refocus={refocus} />}
      {readOnly ? null : <DocxLinkPill store={store} refocus={refocus} />}
      {slots.tools && !readOnly ? createPortal(<DocxTools store={store} api={editor} refocus={refocus} ruler={ruler} onRuler={toggleRuler} />, slots.tools) : null}
      {/* Read-only, the mode shows Viewing and cannot change. */}
      {slots.bar ? createPortal(<DocxModeMenu store={store} refocus={refocus} />, slots.bar) : null}
    </>
  );
}
