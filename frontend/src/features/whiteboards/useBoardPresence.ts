/**
 * @file useBoardPresence.ts
 * @description The whiteboard's side of presence: turns the shared presence layer's peers into the cursors to draw (see RemoteCursors) and publishes this person's pointer. Who is here, the heartbeat and leaving are the layer's job (`src/sync/presence`).
 * Based on docs/api/whiteboards.md (POST /api/items/{id}/presence)
 *
 * Used by: WhiteboardCanvas.
 */
import { useCallback, useMemo } from 'react';
import { usePresence } from '@/sync/presence/usePresence';
import { colorOf } from './pointerColor';
import type { BoardCursor } from './RemoteCursors';

interface Pointer {
  x: number;
  y: number;
  tool: string;
}

/** `sending` is off for a board that is only being looked at: its viewer sees the others and is not seen. */
export function useBoardPresence(itemId: string, sending: boolean) {
  const presence = usePresence(itemId, sending);
  const { publish } = presence;

  /** Called by Excalidraw on every pointer move. */
  const onPointer = useCallback((pointer: Pointer) => publish(pointer), [publish]);

  const cursors = useMemo<BoardCursor[]>(
    () =>
      // A peer that only announced itself (no tool yet) has no pointer on the canvas.
      [...presence.peers.values()].filter((peer) => peer.tool !== '').map((peer) => ({ key: peer.key, name: peer.name, x: peer.x, y: peer.y, color: colorOf(peer.user).background })),
    [presence.peers],
  );
  return { cursors, onPointer };
}
