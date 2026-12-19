/**
 * @file smartCountsStore.ts
 * @description The match counts of smart folders, fetched together: one `POST /api/smart/counts` for every folder that wants a count (the sidebar, the Drive rows in view, the palette), refreshed 2 s after item and task events and when the window gets focus, with the ETag making an unchanged answer free. A count the server could not finish in time is asked for again once.
 * Used by: the sidebar section, the Drive rows and the command palette.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchSmartCounts, type SmartCount, type SmartCountEntry } from '@/api/smartApi';

interface SmartCountsState {
  counts: Record<string, SmartCount | null>;
  /** Asks about these folders now. Entries are `{key: id}` for stored folders and `{key, doc}` for built-ins. */
  refresh: (workspace: string, entries: SmartCountEntry[]) => Promise<void>;
  reset: () => void;
}

const etags = new Map<string, string>();

export const useSmartCountsStore = create<SmartCountsState>()(
  devtools(
    (set) => ({
      counts: {},
      refresh: async (workspace, entries) => {
        if (entries.length === 0) return;
        const signature = entries.map((e) => e.key).join(',');
        let pending = entries;
        for (let attempt = 0; attempt < 2 && pending.length > 0; attempt++) {
          const response = await fetchSmartCounts(workspace, pending, attempt === 0 ? etags.get(signature) : undefined);
          if (response.notModified) return;
          if (attempt === 0) etags.set(signature, response.etag);
          set((s) => ({ counts: { ...s.counts, ...Object.fromEntries(Object.entries(response.counts).filter(([, v]) => v !== null)) } }), false, 'refresh');
          // Counts that did not finish within the server's budget are asked for once more.
          pending = pending.filter((e) => response.counts[e.key] === null);
        }
      },
      reset: () => {
        etags.clear();
        set({ counts: {} }, false, 'reset');
      },
    }),
    { name: 'SmartCountsStore' },
  ),
);
