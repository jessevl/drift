/**
 * @file thumbTokenStore.ts
 * @description Access tokens for thumbnails, fetched in batches: tiles ask for the token of their blob, the store collects the requests of one frame and sends them as a single call.
 * Based on docs/api/blobs.md ("POST /api/blobs/tokens")
 *
 * A token lasts an hour; the store keeps them for 50 minutes and asks again after that.
 * Used by: the thumbnail hook of tiles and cards, file sources (viewers), live clips, the strip backfill.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchBlobTokens } from '@/api/blobsApi';

const TTL_MS = 50 * 60 * 1000;
const BATCH = 200;
/** Most tokens kept: a long scroll through a big library would otherwise keep one per photo seen (and copy them all on every batch). */
export const MAX_TOKENS = 3000;

/** The tokens with `added` merged in, the oldest dropped past MAX_TOKENS. */
export function mergeTokens(tokens: TokenState['tokens'], added: TokenState['tokens']): TokenState['tokens'] {
  const merged = { ...tokens, ...added };
  const keys = Object.keys(merged);
  if (keys.length <= MAX_TOKENS) return merged;
  keys.sort((a, b) => (merged[a]?.at ?? 0) - (merged[b]?.at ?? 0));
  for (const key of keys.slice(0, keys.length - MAX_TOKENS)) delete merged[key];
  return merged;
}

type TokenEntry = { token: string; at: number };

/** Whether a kept token is still inside the window the store trusts (the server's hour, less a margin). */
export function isFresh(entry: TokenEntry | undefined, now = Date.now()): entry is TokenEntry {
  return entry !== undefined && now - entry.at < TTL_MS;
}

interface TokenState {
  tokens: Record<string, TokenEntry>;
  /** Asks for the token of a blob unless one is fresh or already requested. */
  request: (sha: string) => void;
}

let pending = new Set<string>();
let scheduled = false;

export const useThumbTokenStore = create<TokenState>()(
  devtools(
    (set, get) => ({
      tokens: {},
      request: (sha) => {
        if (isFresh(get().tokens[sha])) return;
        pending.add(sha);
        if (scheduled) return;
        scheduled = true;
        setTimeout(() => {
          const hashes = [...pending];
          pending = new Set();
          scheduled = false;
          for (let i = 0; i < hashes.length; i += BATCH) {
            fetchBlobTokens(hashes.slice(i, i + BATCH))
              .then((tokens) => {
                const at = Date.now();
                set((s) => ({ tokens: mergeTokens(s.tokens, Object.fromEntries(Object.entries(tokens).map(([hash, token]) => [hash, { token, at }]))) }), false, 'request');
              })
              .catch(() => undefined);
          }
        }, 16);
      },
    }),
    { name: 'ThumbTokenStore' },
  ),
);

/**
 * The token of a blob, asked for when it is missing or old. With `keepStale` an old token is still returned until the
 * new one arrives: right for thumbnails, which the service worker answers by hash whatever the token, so tiles do not
 * blank while it renews. Without it an old token counts as none, because a media element turns the server's 401 into
 * a playback error it never recovers from.
 */
export function useBlobToken(sha: string | null, keepStale = false): string | undefined {
  const entry = useThumbTokenStore((s) => (sha ? s.tokens[sha] : undefined));
  const fresh = isFresh(entry);
  useEffect(() => {
    if (sha && !fresh) useThumbTokenStore.getState().request(sha);
  }, [sha, fresh]);
  return fresh || keepStale ? entry?.token : undefined;
}
