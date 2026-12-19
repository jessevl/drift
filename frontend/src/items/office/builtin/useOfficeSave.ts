/**
 * @file useOfficeSave.ts
 * @description The office editor's saving, as Pages save: automatic a moment after typing stops (and never in the middle of a cell entry), Ctrl/Cmd+S at once, and once more on the way out. There is no Save button; the docked bar's save indicator says "Saving" and "Saved". A save that fails, a file changed elsewhere since it was opened, and a file someone else took over stay in the indicator with their words, and only then does leaving ask first.
 *
 * Saves go under the office lock (one version per editing session, labelled "Edited in the document editor"); a copy goes through the upload path and needs no lock.
 * Used by: BuiltinOfficeEditor.
 */
import { useBlocker } from '@tanstack/react-router';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { toastSuccess } from '@frameer/components';
import { saveUnderOfficeLock, type LockHeld } from '@/api/builtinOfficeApi';
import { saveFileBytes, type SaveMode } from '@/items/edit/saveFile';
import type { Item } from '@/items/types';
import { useSaveStatusStore } from '@/stores/saveStatusStore';
import type { PaneApi } from './panes/paneTypes';
import { INITIAL_SAVE_STATE, saveReducer, type SaveState } from './saveState';
import { heldNotice } from './useBuiltinLock';

/** The document is saved this long after the last change. */
export const AUTOSAVE_MS = 3000;

interface OfficeSaveOptions {
  item: Item;
  /** The office lock this session edits under; empty when the file opened read-only. */
  lock: string;
  /** The server version the file was opened at; a save checks it, then moves it on. */
  openedVersionRef: { current: string };
  /** The open pane, once it is ready. */
  pane: () => PaneApi | null;
  /** Someone else holds the file now (the lock lapsed while this device slept). */
  lost: LockHeld | null;
  /** Why the file opened read-only, in a few words for the bar ("Anna is editing"). */
  notice: string;
  /** A copy was saved: the editor opens it. */
  onCopied: (itemId: string) => void;
}

export interface OfficeSave {
  state: SaveState;
  /** Someone else holds the file: only a copy can keep these changes. */
  takenBy: LockHeld | null;
  save: (mode?: SaveMode) => Promise<boolean>;
  /** Saves the document as a new file next to this one, then opens it (read-only files too: "Make a copy"). */
  saveCopy: () => Promise<void>;
  onChange: (version: string | null) => void;
  /** The leave question after a failed save: stay, or leave without the changes. */
  leave: { asking: boolean; stay: () => void; go: () => void };
}

export function useOfficeSave({ item, lock, openedVersionRef, pane: paneOf, lost, notice, onCopied }: OfficeSaveOptions): OfficeSave {
  const [state, dispatch] = useReducer(saveReducer, INITIAL_SAVE_STATE);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const readOnly = !lock;
  const [refused, setRefused] = useState<LockHeld | null>(null);
  const takenBy = lost ?? refused;
  const inflight = useRef<Promise<boolean> | null>(null);
  const [writes, setWrites] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  // The version the last save wrote: the editors report the last keystroke's change late, often after Ctrl+S took it.
  const savedVersion = useRef<string | null>(null);

  const write = useCallback(
    async (mode: SaveMode): Promise<boolean> => {
      const pane = paneOf();
      if (!pane) return false;
      dispatch({ type: 'start' });
      try {
        const out = await pane.save();
        // Under the lock: the first save of the session adds the session's version, later ones update it.
        const outcome = await saveUnderOfficeLock(item.id, lock, mode === 'version' ? openedVersionRef.current : '', out.bytes);
        if (outcome.status !== 'saved') {
          if (outcome.status === 'conflict') dispatch({ type: 'conflict' });
          else if (outcome.status === 'error') dispatch({ type: 'fail', message: outcome.message });
          else {
            setRefused(outcome.held);
            dispatch({ type: 'fail', message: heldNotice(outcome.held).replace('Open read-only: ', 'Not saved: ') });
          }
          return false;
        }
        savedVersion.current = out.version;
        setWrites((count) => count + 1);
        dispatch({ type: 'done', version: out.version });
        // The session's version becomes the one later saves are checked against.
        openedVersionRef.current = outcome.version;
        return true;
      } catch (error) {
        dispatch({ type: 'fail', message: error instanceof Error ? error.message : 'Could not save' });
        return false;
      }
    },
    [paneOf, item.id, lock, openedVersionRef],
  );

  const save = useCallback(
    async (mode: SaveMode = 'version'): Promise<boolean> => {
      if (readOnly || takenBy) return false;
      window.clearTimeout(timer.current);
      // One save at a time: a request during a save waits for it, then writes what changed since.
      while (inflight.current) await inflight.current;
      const running = write(mode);
      inflight.current = running;
      try {
        return await running;
      } finally {
        inflight.current = null;
      }
    },
    [readOnly, takenBy, write],
  );
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  const saveCopy = useCallback(async () => {
    const pane = paneOf();
    if (!pane) return;
    try {
      const out = await pane.save();
      const file = new File([out.bytes as BlobPart], item.name, { type: item.mime || 'application/octet-stream' });
      const outcome = await saveFileBytes(item, file, 'copy', '');
      if (outcome.status !== 'saved') return void dispatch({ type: 'fail', message: outcome.status === 'error' ? outcome.message : 'Could not save a copy' });
      toastSuccess(`Saved as ${outcome.name}`);
      // The copy holds these changes: nothing is left to save here.
      dispatch({ type: 'done', version: out.version });
      onCopied(outcome.item);
    } catch (error) {
      dispatch({ type: 'fail', message: error instanceof Error ? error.message : 'Could not save a copy' });
    }
  }, [paneOf, item, onCopied]);

  // A change restarts the quiet-spell timer; the save fires when it runs out. A save writes an open cell entry as it
  // stands (a half-typed formula would become text), so while one is open the autosave waits another quiet spell.
  const onChange = useCallback(
    (version: string | null) => {
      if (version !== null && version === savedVersion.current && !inflight.current) return;
      dispatch({ type: 'change', version });
      const autosave = () => {
        if (paneOf()?.entering?.()) timer.current = window.setTimeout(autosave, AUTOSAVE_MS);
        else void saveRef.current();
      };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(autosave, AUTOSAVE_MS);
    },
    [paneOf],
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // A save that ends with nothing newer (a late report of the saved edit included) leaves no autosave pending; one that
  // ends with a change made during it saves that change after the usual quiet spell.
  useEffect(() => {
    if (state.status === 'saved') window.clearTimeout(timer.current);
  }, [state.status]);

  useSaveStatus(item.id, state, writes > 0, readOnly ? notice || 'Read-only' : null, takenBy);

  // Ctrl/Cmd+S in the capture phase: the slide editor's text box keeps the key to itself while it is being typed in, and focus
  // outside the document would otherwise reach the browser's "Save page".
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Leaving saves first; only a save that cannot land asks. Closing the tab cannot wait for a save, so the browser asks while anything is unsaved.
  const blocker = useBlocker({
    shouldBlockFn: async () => {
      if (readOnly || stateRef.current.status === 'saved') return false;
      if (!takenBy && stateRef.current.status !== 'conflict' && (await saveRef.current())) return false;
      return true;
    },
    enableBeforeUnload: () => !readOnly && stateRef.current.status !== 'saved',
    withResolver: true,
  });
  const leave = {
    asking: blocker.status === 'blocked',
    stay: () => blocker.reset?.(),
    go: () => blocker.proceed?.(),
  };

  return { state, takenBy, save, saveCopy, onChange, leave };
}

/** Mirrors the session's state into the docked bar's save indicator. */
/** `saved`: this session wrote the file at least once (opening it is "saved" too, but says nothing). */
function useSaveStatus(itemId: string, state: SaveState, saved: boolean, readOnly: string | null, takenBy: LockHeld | null): void {
  useEffect(() => {
    const store = useSaveStatusStore.getState();
    if (takenBy) store.fail(itemId, takenBy.self ? 'Open in another window' : `${takenBy.holder ?? 'Someone'} is editing`);
    else if (readOnly !== null) store.fail(itemId, readOnly);
    else if (state.status === 'saving') store.begin(itemId);
    else if (state.status === 'saved' && saved) {
      // A quick save can land before its "Saving" was ever drawn: the indicator still says "Saved".
      if (store.itemId !== itemId) store.begin(itemId);
      store.done(itemId);
    }
    else if (state.status === 'conflict') store.fail(itemId, 'Changed elsewhere');
    else if (state.status === 'error') store.fail(itemId);
  }, [itemId, state.status, saved, readOnly, takenBy]);
  useEffect(() => () => useSaveStatusStore.getState().clear(itemId), [itemId]);
}
