/**
 * @file linkedStore.ts
 * @description The linked folders the signed-in person sees in the open workspace, and the hour-long file tokens for them. Loaded when the Drive root opens; a failed load leaves the list empty (Drive then shows no strip).
 * Used by: the Drive root's strip, the linked-folder view and the file source of the viewers.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchLinkedFolders, fetchLinkedToken, type LinkedFolder } from '@/api/linkedApi';

const TOKEN_TTL_MS = 50 * 60 * 1000;

interface LinkedState {
  /** The workspace the folders belong to. */
  workspace: string | null;
  folders: LinkedFolder[];
  tokens: Record<string, { token: string; at: number }>;
  load: (workspace: string) => Promise<void>;
  /** Asks for the token of a folder unless a fresh one is there or on its way. */
  requestToken: (workspace: string, name: string) => void;
}

const tokenKey = (workspace: string, name: string): string => `${workspace}:${name}`;
const asking = new Set<string>();

export const useLinkedStore = create<LinkedState>()(
  devtools(
    (set, get) => ({
      workspace: null,
      folders: [],
      tokens: {},
      load: async (workspace) => {
        try {
          const folders = await fetchLinkedFolders(workspace);
          set({ workspace, folders }, false, 'load');
        } catch {
          set({ workspace, folders: [] }, false, 'load/failed');
        }
      },
      requestToken: (workspace, name) => {
        const key = tokenKey(workspace, name);
        const known = get().tokens[key];
        if ((known && Date.now() - known.at < TOKEN_TTL_MS) || asking.has(key)) return;
        asking.add(key);
        fetchLinkedToken(workspace, name)
          .then((token) => set((s) => ({ tokens: { ...s.tokens, [key]: { token, at: Date.now() } } }), false, 'token'))
          .catch(() => undefined)
          .finally(() => asking.delete(key));
      },
    }),
    { name: 'LinkedStore' },
  ),
);

/** The folder token, or null while it is on its way. Asks for it on first use. */
export function useLinkedToken(workspace: string | null, name: string | null): string | null {
  const key = workspace && name ? tokenKey(workspace, name) : '';
  const token = useLinkedStore((s) => (key ? s.tokens[key]?.token : undefined));
  const request = useLinkedStore((s) => s.requestToken);
  useEffect(() => {
    if (workspace && name) request(workspace, name);
  }, [workspace, name, request]);
  return token ?? null;
}
