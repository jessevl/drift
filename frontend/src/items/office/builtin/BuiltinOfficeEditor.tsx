/**
 * @file BuiltinOfficeEditor.tsx
 * @description The view of a .docx, .xlsx or .pptx file at `/i/<id>`: the document editor (BetterOffice: Rust engines compiled to WebAssembly) in Drift's stage, like a page. The docked bar keeps Drift's breadcrumb (the way back), the save indicator, the pane's own controls (Word's mode, PowerPoint's Present), Share and the item menu; the format's tools sit in one row under the bar, on the bar's material; the editor fills the stage below.
 *
 * Takes the office lock (useBuiltinLock), loads the file's bytes and mounts the pane for its format; saving is automatic (useOfficeSave). A file someone else holds opens read-only, with their name in the bar and "Make a copy".
 * The pane stays hidden behind "Opening…" until its editor reports ready (or fails): the engines draw their name box and grid before the document is open, and a cell chosen or typed into then was lost when it opened.
 * Loaded on demand (lazy) from the item view; each format's engine is its own lazy chunk, fetched only when such a file is opened.
 * Used by: ItemView.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from '@tanstack/react-router';
import { toastError } from '@frameer/components';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { MoreHorizontal, Share2 } from '@/items/icons/lucide';
import type { LockHeld } from '@/api/builtinOfficeApi';
import { ConfirmDiscardModal } from '@/items/ConfirmDiscardModal';
import { itemHref } from '@/items/hrefs';
import { useFileSource } from '@/items/preview/useFileSource';
import { ViewerLoading, ViewerMessage } from '@/items/preview/viewers/shared';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { useStageStatsStore } from '@/stores/stageStatsStore';
import { extensionOf } from '../officeSupport';
import { useEditorTheme } from '../useEditorTheme';
import { builtinKindOfExtension, type BuiltinKind } from './builtinKind';
import type { PaneApi, PaneProps } from './panes/paneTypes';
// The editors' chrome on Frameer's tokens, in both themes.
import './editorTheme.css';
import { useBuiltinLock } from './useBuiltinLock';
import { useKeyboardRoom } from './useKeyboardRoom';
import { useOfficeSave } from './useOfficeSave';

const DocxPane = lazy(() => import('./panes/DocxPane').then((m) => ({ default: m.DocxPane })));
const XlsxPane = lazy(() => import('./panes/XlsxPane').then((m) => ({ default: m.XlsxPane })));
const PptxPane = lazy(() => import('./panes/PptxPane').then((m) => ({ default: m.PptxPane })));
const PANES: Record<BuiltinKind, typeof DocxPane> = { docx: DocxPane, xlsx: XlsxPane, pptx: PptxPane };

/** Ctrl/Cmd chords Drift itself answers behind the editor: select all, copy, cut and paste files, new folder, the command palette, the sidebar. */
const DRIFT_CHORDS = new Set(['a', 'c', 'x', 'v', 'n', 'k', '\\']);

/** Whether a key may bubble past the editor: a Ctrl/Cmd chord that is not one of Drift's own. */
function passesToDocument(event: { ctrlKey: boolean; metaKey: boolean; key: string }): boolean {
  return (event.ctrlKey || event.metaKey) && !DRIFT_CHORDS.has(event.key.toLowerCase());
}

/** The read-only notice in a few words for the bar: "Anna is editing", "Open in another window". */
function barWords(notice: string): string {
  if (notice.includes('another window')) return 'Open in another window';
  const words = notice.replace('Open read-only: ', '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function BuiltinOfficeEditor({ item }: { item: Item }) {
  const kind = builtinKindOfExtension(extensionOf(item.name));
  const source = useFileSource(item);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [failed, setFailed] = useState(false);
  const opened = useRef('');
  const { lock, lost } = useBuiltinLock(item.id);

  // The bytes are read once: a version saved by someone else while editing must surface as a conflict at save time.
  const url = source.status === 'ready' ? source.source.url : null;
  const version = source.status === 'ready' ? source.source.version : '';
  useEffect(() => {
    if (!url || bytes) return;
    const abort = new AbortController();
    fetch(url, { signal: abort.signal })
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((buffer) => {
        opened.current = version;
        setBytes(new Uint8Array(buffer));
      })
      .catch(() => !abort.signal.aborted && setFailed(true));
    return () => abort.abort();
  }, [url, version, bytes]);

  if (!kind || source.status === 'error' || failed) return <Stage name={item}><ViewerMessage>This file isn’t available right now.</ViewerMessage></Stage>;
  // The pane mounts once the lock has answered: switching it to read-only later would reload the document.
  if (!bytes || lock.status === 'pending') return <Stage name={item}><ViewerLoading /></Stage>;
  return (
    <EditorSession
      item={item}
      kind={kind}
      bytes={bytes}
      openedVersionRef={opened}
      lock={lock.status === 'edit' ? lock.lock : ''}
      notice={lock.status === 'view' ? lock.notice : ''}
      lost={lost}
    />
  );
}

interface SessionProps {
  item: Item;
  kind: BuiltinKind;
  bytes: Uint8Array;
  openedVersionRef: { current: string };
  /** The office lock this session edits under; empty when the file opened read-only. */
  lock: string;
  /** Why the file opened read-only. */
  notice: string;
  /** Someone else holds the file now (the lock lapsed while this device slept). */
  lost: LockHeld | null;
}

/** The stage the editor fills, under the docked bar (the stage's scroll box already starts below it); the name is the heading for assistive technology (the visible one is the breadcrumb's last crumb). */
function Stage({ name, children }: { name: Item; children: ReactNode }) {
  return (
    <div className="relative h-full w-full overflow-hidden" data-testid="office-stage">
      <h1 className="sr-only">
        <ItemName name={name.name} type={name.type} />
      </h1>
      {children}
    </div>
  );
}

function EditorSession({ item, kind, bytes, openedVersionRef, lock, notice, lost }: SessionProps) {
  const readOnly = !lock;
  const dark = useEditorTheme() === 'dark';
  const router = useRouter();
  const api = useRef<PaneApi | null>(null);
  const onCopied = useCallback((id: string) => router.history.push(itemHref(id)), [router]);
  const pane = useCallback(() => api.current, []);
  // Until the editor is ready it is out of reach (hidden, so neither a click nor a key lands in it); a failure shows the pane too, with the editor's own message.
  const [ready, setReady] = useState(false);
  const office = useOfficeSave({ item, lock, openedVersionRef, pane, lost, notice: barWords(notice), onCopied });
  const { state, takenBy, save, saveCopy } = office;
  // On a phone the keyboard covers the bottom of the pane: the pane gives that part up so the editor refits above it.
  const paneRef = useRef<HTMLDivElement>(null);
  const keyboardRoom = useKeyboardRoom(paneRef);
  // Where the pane draws its tools: the row under the bar, and its controls in the bar.
  const [toolsEl, setToolsEl] = useState<HTMLDivElement | null>(null);
  const [barEl, setBarEl] = useState<HTMLSpanElement | null>(null);

  // The docked bar: the pane's own controls, what a failed or impossible save offers, the coral Share and the item menu.
  const tools = useMemo<StageTool[]>(() => {
    const pill = (id: string, label: string, run: () => void): StageTool => ({ id, label, pill: true, onClick: run });
    const offers: StageTool[] = readOnly
      ? [pill('copy', 'Make a copy', () => void saveCopy())]
      : takenBy
        ? [pill('copy', 'Save as copy', () => void saveCopy())]
        : state.status === 'conflict'
          ? [pill('copy', 'Save as copy', () => void saveCopy()), pill('overwrite', 'Overwrite', () => void save('overwrite'))]
          : state.status === 'error'
            ? [pill('retry', 'Try again', () => void save())]
            : [];
    return [
      { id: 'pane', label: 'Editor controls', node: <span ref={setBarEl} className="flex items-center gap-2 empty:hidden" />, onClick: () => undefined },
      ...offers,
      { id: 'share', label: 'Share', icon: Share2, primary: true, onClick: () => useShareDialogStore.getState().open(item) },
      // Rename from the menu opens the field in the breadcrumb, where the open file's name is.
      { id: 'more', label: 'More', icon: MoreHorizontal, onClick: (anchor) => useItemMenuStore.getState().open('menu', [item], anchor, { surface: 'header' }) },
    ];
  }, [item, readOnly, takenBy, state.status, save, saveCopy]);
  useStageTools(tools);

  // The stage's status line (the sum of the selected cells) does not outlive the editor.
  useEffect(() => () => useStageStatsStore.getState().clear(), []);
  const onStatus = useCallback((text: string | null) => (text ? useStageStatsStore.getState().publishText(text) : useStageStatsStore.getState().clear()), []);

  const Pane = PANES[kind];
  const paneProps: PaneProps = {
    bytes,
    fileName: item.name,
    readOnly,
    dark,
    slots: { tools: toolsEl, bar: barEl },
    onChange: office.onChange,
    onReady: (next) => {
      api.current = next;
      setReady(true);
    },
    onSaveRequest: () => void save(),
    onError: (error) => {
      setReady(true);
      toastError(error.message);
    },
    onStatus,
  };

  return (
    // Keys typed in the document must not reach the file list or the shell's shortcuts (arrows, Enter, letters, Escape, and their own chords): React events bubble through portals, so the editors' menus are covered too.
    // Other Ctrl/Cmd chords go on: the editors register shortcuts such as fill down on the document, which a stopped event never reaches.
    <div className="contents" data-testid="builtin-office" data-kind={kind} data-save={state.status} onKeyDown={(event) => !passesToDocument(event) && event.stopPropagation()}>
      <Stage name={item}>
        {readOnly ? null : (
          <div
            ref={setToolsEl}
            className="absolute inset-x-0 top-0 z-20 h-12 border-b border-[var(--line)] bg-[var(--bar)] backdrop-blur-xl backdrop-saturate-150"
          />
        )}
        <div
          ref={paneRef}
          data-keyboard={keyboardRoom ? '' : undefined}
          data-testid="office-pane"
          aria-busy={ready ? undefined : true}
          style={{ ...(keyboardRoom ? { paddingBottom: keyboardRoom } : {}), ...(ready ? {} : { visibility: 'hidden' as const }) }}
          className={`absolute inset-x-0 bottom-0 overflow-hidden bg-[var(--paper-2)] text-[var(--ink)] ${readOnly ? 'top-0' : 'top-12'}`}
        >
          <Suspense fallback={null}>
            <Pane {...paneProps} />
          </Suspense>
        </div>
        {ready ? null : (
          <div className={`absolute inset-x-0 bottom-0 bg-[var(--paper-2)] ${readOnly ? 'top-0' : 'top-12'}`}>
            <ViewerLoading label="Opening…" />
          </div>
        )}
      </Stage>
      <ConfirmDiscardModal open={office.leave.asking} onCancel={office.leave.stay} onDiscard={office.leave.go} />
    </div>
  );
}
