/**
 * @file events.ts
 * @description Event subscription and emission for the sync engine.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/events.ts
 *
 * Used by: the engine and the sync store.
 */
import { devLog } from '@/lib/config';
import type { SyncEvent, SyncEventListener } from './types';

/** A set of listeners; a throwing listener never stops the others. */
export class SyncEventEmitter {
  private listeners = new Set<SyncEventListener>();

  /** Subscribes to sync events. Returns the unsubscribe function. */
  subscribe(listener: SyncEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: SyncEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (e) {
        devLog('[SyncEngine] Event listener error:', e);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
