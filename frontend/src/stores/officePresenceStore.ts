/**
 * @file officePresenceStore.ts
 * @description Who has which file open in the document editor, by file id: the source of the "Editing" chip on Drive rows and the facepile in the file view. One snapshot fetch, then the server's realtime pushes; a person who stops being repeated (a crashed tab) drops out after STALE_MS.
 *
 * Used by: useOfficePresence, EditingMark, QuickLookHeader.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { listEditing, type EditingMessage, type OfficeEditor } from '@/api/officeApi';

/** The editor's heartbeat is 30 seconds; three missed beats and the person is gone (the server uses 90 as well). */
export const STALE_MS = 90_000;

interface PresenceState {
  byItem: Record<string, OfficeEditor[]>;
  /** When each person was last heard for a file, by `${item}|${user}`. Not shown, only used to expire entries. */
  seen: Record<string, number>;
  /** Replaces everything with a fresh snapshot of the workspace. */
  refresh: (workspace: string) => Promise<void>;
  /** Applies one pushed change. */
  apply: (message: EditingMessage, now?: number) => void;
  /** Drops people not heard for STALE_MS. */
  sweep: (now?: number) => void;
  clear: () => void;
}

function without(list: OfficeEditor[], user: string): OfficeEditor[] {
  return list.filter((editor) => editor.user !== user);
}

export const useOfficePresenceStore = create<PresenceState>()(
  devtools(
    (set, get) => ({
      byItem: {},
      seen: {},
      refresh: async (workspace) => {
        try {
          const byItem = await listEditing(workspace);
          const now = Date.now();
          const seen: Record<string, number> = {};
          for (const [item, editors] of Object.entries(byItem)) for (const editor of editors) seen[`${item}|${editor.user}`] = now;
          set({ byItem, seen }, false, 'refresh');
        } catch {
          // Presence is a courtesy: a failed fetch keeps what was shown.
        }
      },
      apply: (message, now = Date.now()) => {
        const { byItem, seen } = get();
        const rest = without(byItem[message.item] ?? [], message.user);
        const nextSeen = { ...seen };
        const nextItems = { ...byItem };
        if (message.editing) {
          nextItems[message.item] = [...rest, { user: message.user, name: message.name }];
          nextSeen[`${message.item}|${message.user}`] = now;
        } else {
          delete nextSeen[`${message.item}|${message.user}`];
          if (rest.length > 0) nextItems[message.item] = rest;
          else delete nextItems[message.item];
        }
        set({ byItem: nextItems, seen: nextSeen }, false, 'apply');
      },
      sweep: (now = Date.now()) => {
        const { byItem, seen } = get();
        const stale = Object.keys(seen).filter((key) => now - (seen[key] ?? now) > STALE_MS);
        if (stale.length === 0) return;
        const nextItems: Record<string, OfficeEditor[]> = {};
        const nextSeen = { ...seen };
        for (const key of stale) delete nextSeen[key];
        for (const [item, editors] of Object.entries(byItem)) {
          const kept = editors.filter((editor) => `${item}|${editor.user}` in nextSeen);
          if (kept.length > 0) nextItems[item] = kept;
        }
        set({ byItem: nextItems, seen: nextSeen }, false, 'sweep');
      },
      clear: () => set({ byItem: {}, seen: {} }, false, 'clear'),
    }),
    { name: 'OfficePresenceStore' },
  ),
);
