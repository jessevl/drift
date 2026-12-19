/**
 * @file useItemDocument.ts
 * @description The link between a native item's document in the sync engine and its editor (the page editor, the whiteboard canvas): loads the document when the item opens, saves the editor's content (debounced, and on the way out), and reports documents that changed on another device.
 * Based on planneer@a73f6b2:frontend/src/stores/pagesStore.ts (draftContent, saveCurrentPage) and components/pages/PageEditor.tsx (the save and remote-sync effects)
 *
 * The engine is the store: `ensureDoc` loads, `offlineUpdateItem` saves (the engine diffs a page into block patches), and the engine's
 * `doc-changed` event announces a change. The engine also announces the editor's own saves, so a document equal to the
 * one just saved or loaded is not a remote change.
 * The save delay is an option.
 * Used by: PageEditor, the whiteboard canvas.
 */
import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { markPageEdited } from '@/lib/freshPages';
import { sendCheckpoint } from '@/api/pageVersionsApi';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { useSaveStatusStore } from '@/stores/saveStatusStore';
import { offlineUpdateItem } from '@/sync/adapter';
import { syncEngine } from '@/sync/engine';
import { docsEqual } from '@/sync/engine/docMerge';
import { docHash, dropDraft, readDraft, writeDraft } from '@/sync/pageDraft';

/** How long typing pauses before the document is saved, unless the caller asks for another delay. */
const DEFAULT_SAVE_DELAY_MS = 800;

/** The most often a draft is written while typing continues (see pageDraft). */
const DRAFT_EVERY_MS = 100;

/**
 * The waits before each extra attempt to load a document that is not on the device while online (ms). A page opened right after the app starts is often not in the device's store yet (the workspace is still syncing): the
 * first attempts are short, since they only read the device and the item usually lands within a few hundred ms, and a
 * wait of 600 ms there was the whole "first open is slow" gap. Later ones are longer so a failing server is not hammered.
 */
const LOAD_RETRY_DELAYS_MS: readonly number[] = [80, 120, 200, 300, 500, 900, 1500];

/** The engine pushes a save to the server within a moment; the leave checkpoint waits a little so it finds the edit there. */
const CHECKPOINT_DELAY_MS = 2500;

export type DocumentState =
  | { status: 'loading' }
  /** The page's document is on this device (an empty page has no document yet; `doc` is then null). */
  | { status: 'ready'; doc: string | null; mayBeIncomplete: boolean }
  /** Offline and the document was never fetched on this device. */
  | { status: 'unavailable' };

interface Options {
  /** Called with a document another device changed. */
  onRemote: (doc: string) => void;
  /** How long to wait after the last change before saving (ms). */
  saveDelayMs?: number;
  /**
   * A change from another device that arrives while a save is waiting is handed to the editor after the save, instead
   * of being dropped. For editors that merge it into what they show (the whiteboard canvas); a page editor replaces its
   * content, so pages leave it off.
   */
  redeliver?: boolean;
}

export function useItemDocument(itemId: string, { onRemote, saveDelayMs = DEFAULT_SAVE_DELAY_MS, redeliver = false }: Options) {
  const [state, setState] = useState<{ itemId: string; value: DocumentState }>({ itemId, value: { status: 'loading' } });
  // The document as the engine last had it (loaded or saved here), to tell echoes from remote changes.
  const knownRef = useRef<string | null>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The documents a draft may be applied to on the next open: the one last loaded or confirmed stored on the device, and every one handed to the store since whose write has not finished (a page closed at once may leave any of them as the stored one). Their hashes are worked out once per document, not per keystroke.
  const storedRef = useRef<string | null>(null);
  const unconfirmedRef = useRef<string[]>([]);
  const hashesRef = useRef<Map<string | null, string>>(new Map());
  const pendingRef = useRef<Record<string, unknown> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef<Promise<void>>(Promise.resolve());
  // Whether this visit changed the page: leaving it then asks the server to snapshot the history.
  const editedRef = useRef(false);
  // Saves that the engine has not finished: the echo of an earlier one can arrive after a later save was handed over, and is not a remote change.
  const inFlightRef = useRef(0);
  const onRemoteRef = useRef(onRemote);
  // A remote change arrived while a save was waiting or running: it is handed to the editor once the save has settled.
  const remoteDeferredRef = useRef(false);

  useEffect(() => {
    onRemoteRef.current = onRemote;
  });

  /** Gives the editor the engine's document when it differs from what the editor last saved or was given. */
  const deliverRemote = useCallback(() => {
    void syncEngine.ensureDoc(itemId).then((result) => {
      // The engine stores a document with its keys in another order than the editor writes them, so compare values:
      // an echo that differs only in key order would otherwise be applied as a remote change and reset the caret.
      if (result.doc === null || docsEqual(result.doc, knownRef.current)) return;
      // Typing in progress wins; the change is delivered after the save that is waiting or running.
      if (pendingRef.current || inFlightRef.current > 0) {
        remoteDeferredRef.current = redeliver;
        return;
      }
      knownRef.current = result.doc;
      storedRef.current = result.doc;
      onRemoteRef.current(result.doc);
    });
  }, [itemId, redeliver]);

  /** Saves what is waiting. Resolves when the engine has the change on the device. */
  const flush = useCallback((): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const content = pendingRef.current;
    if (!content) return savingRef.current;
    pendingRef.current = null;

    const text = JSON.stringify(content);
    if (text === knownRef.current) return savingRef.current;
    knownRef.current = text;
    unconfirmedRef.current.push(text);
    editedRef.current = true;
    markPageEdited(itemId);
    usePageVersionStore.getState().markEdited(itemId);
    inFlightRef.current += 1;
    useSaveStatusStore.getState().begin(itemId);
    savingRef.current = savingRef.current
      .then(() => offlineUpdateItem(itemId, { doc: content }))
      .then(() => {
        storedRef.current = text;
        const unconfirmed = unconfirmedRef.current;
        unconfirmedRef.current = unconfirmed.slice(unconfirmed.indexOf(text) + 1);
        dropDraft(itemId, text);
      })
      .catch((error: unknown) => {
        console.error('[useItemDocument] Saving the document failed', error);
      })
      .finally(() => {
        inFlightRef.current -= 1;
        if (inFlightRef.current === 0) useSaveStatusStore.getState().done(itemId);
        if (redeliver && inFlightRef.current === 0 && remoteDeferredRef.current && !pendingRef.current) {
          remoteDeferredRef.current = false;
          deliverRemote();
        }
      });
    return savingRef.current;
  }, [itemId, deliverRemote, redeliver]);

  /** Writes the draft of what is waiting for its save (the document it was made from is the one last loaded or saved here). */
  const writeDraftNow = useCallback(() => {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = null;
    const content = pendingRef.current;
    if (!content) return;
    const docs = [storedRef.current, ...unconfirmedRef.current];
    const known = hashesRef.current;
    for (const doc of known.keys()) if (!docs.includes(doc)) known.delete(doc);
    const bases = docs.map((doc) => {
      let hash = known.get(doc);
      if (hash === undefined) known.set(doc, (hash = docHash(doc)));
      return hash;
    });
    writeDraft(itemId, bases, JSON.stringify(content));
  }, [itemId]);

  /** Schedules a save of the editor's content. */
  const save = useCallback(
    (content: Record<string, unknown>) => {
      pendingRef.current = content;
      // The draft is written at most every DRAFT_EVERY_MS while typing (serializing the whole page per key is what a 3,000-word page cannot afford), and at once when the page is hidden or closed.
      draftTimerRef.current ??= setTimeout(writeDraftNow, DRAFT_EVERY_MS);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void flush(), saveDelayMs);
    },
    [flush, saveDelayMs, writeDraftNow],
  );

  // Load the document when the page opens.
  useEffect(() => {
    let cancelled = false;
    knownRef.current = null;
    pendingRef.current = null;
    // While online, a document that is not there yet is usually a fetch that failed for a moment (a busy server, a
    // request that raced the item's own sync): ask again a few times before telling the person it is unavailable.
    const load = async (): Promise<Awaited<ReturnType<typeof syncEngine.ensureDoc>>> => {
      let result = await syncEngine.ensureDoc(itemId);
      // A draft left by a tab that closed before its save ran is applied, but only while the page is still the document the draft was made from: if another person or device changed it since, their newer edits are kept and the draft goes.
      const draft = readDraft(itemId);
      if (draft && draft.bases.includes(docHash(result.doc)) && !docsEqual(JSON.stringify(draft.doc), result.doc)) {
        await offlineUpdateItem(itemId, { doc: draft.doc }).catch((error: unknown) => console.error('[useItemDocument] Saving the draft failed', error));
        result = await syncEngine.ensureDoc(itemId);
      }
      dropDraft(itemId);
      for (const delay of LOAD_RETRY_DELAYS_MS) {
        if (cancelled || !navigator.onLine || result.doc !== null || result.contentAvailableOffline) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (!cancelled) result = await syncEngine.ensureDoc(itemId);
      }
      return result;
    };
    void load()
      .then((result) => {
        if (cancelled) return;
        knownRef.current = result.doc;
        storedRef.current = result.doc;
        unconfirmedRef.current = [];
        // A transition: React builds the (large) editor in slices and keeps the placeholder on screen until it is ready, instead of one long task.
        startTransition(() =>
          setState({
            itemId,
            value: result.doc === null && !result.contentAvailableOffline ? { status: 'unavailable' } : { status: 'ready', doc: result.doc, mayBeIncomplete: result.contentMayBeIncomplete },
          }),
        );
      })
      .catch(() => {
        if (!cancelled) setState({ itemId, value: { status: 'unavailable' } });
      });
    return () => {
      cancelled = true;
    };
  }, [itemId]);

  // Documents that changed under the editor: from another device, or the engine's echo of the editor's own save.
  useEffect(() => {
    return syncEngine.subscribe((event) => {
      if (event.type !== 'doc-changed' || (event.data as { id?: string } | undefined)?.id !== itemId) return;
      deliverRemote();
    });
  }, [itemId, deliverRemote]);

  // Save what is waiting when the page closes or the tab goes to the background, and tell the history the person left.
  useEffect(() => {
    const checkpoint = (delay: number) => {
      if (!editedRef.current) return;
      editedRef.current = false;
      if (delay === 0) sendCheckpoint(itemId);
      else window.setTimeout(() => sendCheckpoint(itemId), delay);
    };
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      writeDraftNow();
      void flush();
      checkpoint(1500); // a hidden tab keeps its timers running for a moment
    };
    const onPageHide = () => {
      writeDraftNow();
      void flush();
      checkpoint(0);
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      void flush();
      checkpoint(CHECKPOINT_DELAY_MS);
    };
  }, [flush, itemId, writeDraftNow]);

  // A state that belongs to another page is not shown while the new one loads.
  const value: DocumentState = state.itemId === itemId ? state.value : { status: 'loading' };
  return { document: value, save, flush };
}
