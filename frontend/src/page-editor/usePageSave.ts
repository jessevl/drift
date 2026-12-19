/**
 * @file usePageSave.ts
 * @description How the page hands its content to the document hook's save (sync/useItemDocument): a change marks the page changed, and at the next idle moment, or at once when the page is left (editor/setup/
 * useIdleHandOver), the document is read from the editor as the stored block map, against the document as last stored so the blocks'
 * orders stay where they can (adapter, orders.ts), with the column layout as the only key besides the blocks (pageDoc savedSidecar:
 * table row keys and typeless leftovers are dropped), and handed over only when it differs
 * from that document (a document from another device, or an edit undone, saves nothing). Every hand-over passes the save guard first (saveGuard: a document that would empty
 * blocks with text no edit reached is refused and logged, never saved).
 * Used by: PageSurface.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Editor } from 'slate';
import { useIdleHandOver } from '@/editor/setup/useIdleHandOver';
import { deepEqual } from '@/sync/blockMerge';
import { slateToBlockMap, type BlockMap } from './adapter';
import { savedSidecar } from './pageDoc';
import { hasPendingText, withPendingText } from './pendingText';
import { guardSaves } from './saveGuard';

/** `stored` is the document as stored when the page opened; `sidecar` the stored keys that are not blocks, as they are now. */
export function usePageSave(editor: Editor, save: (content: Record<string, unknown>) => void, stored: BlockMap, sidecar: RefObject<Record<string, unknown>>) {
  const baseRef = useRef<BlockMap>(stored);
  const changedRef = useRef(false);
  const saveRef = useRef(save);
  const [guard] = useState(() => guardSaves(editor));
  useEffect(() => {
    saveRef.current = save;
  });

  const handOver = useCallback(() => {
    // Text Slate holds back on Android is on screen but not yet in the document, nor reported as a change (pendingText).
    if (!changedRef.current && !hasPendingText(editor)) return;
    changedRef.current = false;
    const doc = slateToBlockMap(withPendingText(editor), savedSidecar(sidecar.current), baseRef.current);
    if (deepEqual(doc, baseRef.current)) return;
    const hollow = guard.hollowed(baseRef.current, doc);
    if (hollow.length > 0) {
      console.error(`[PageEditor] Refused a save that would empty ${hollow.length} block(s) with text the person did not change`, hollow.slice(0, 10));
      return;
    }
    baseRef.current = doc;
    guard.reset();
    saveRef.current(doc);
  }, [editor, sidecar, guard]);

  const { schedule, now } = useIdleHandOver(handOver);

  return {
    /** The document changed: it is handed over at the next idle moment. */
    changed: useCallback(() => {
      changedRef.current = true;
      schedule();
    }, [schedule]),
    /** Hands over at once (a document shortened on open is saved so). */
    saveNow: useCallback(() => {
      changedRef.current = true;
      now();
    }, [now]),
    /** A change has not been handed over yet: a document from another device waits (typing wins, as in the document hook). */
    pending: useCallback(() => changedRef.current, []),
    /** The editor now shows `doc`, given by another device. */
    rebase: useCallback(
      (doc: BlockMap) => {
        baseRef.current = doc;
        guard.reset();
      },
      [guard],
    ),
  };
}
