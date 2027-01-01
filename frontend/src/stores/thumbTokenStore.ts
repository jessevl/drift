/**
 * @file thumbTokenStore.ts
 * @description Access tokens for thumbnails, fetched in batches: tiles ask for the token of their blob, the store collects the requests of one frame and sends them together, the latest asked for first.
 * Based on docs/api/blobs.md ("POST /api/blobs/tokens")
 *
 * A token lasts an hour; the store keeps them for 50 minutes and asks again after that. It counts who shows each blob:
 * the token of a shown blob is never dropped (two tiles would otherwise push out each other's token without end), and a
 * blob nobody shows any more, such as a tile a fast scroll went past, is not asked for.
 * Used by: the thumbnail hook of tiles and cards, file sources (viewers), live clips, the strip backfill.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchBlobTokens } from '@/api/blobsApi';

const TTL_MS = 50 * 60 * 1000;
const BATCH = 200;
/** Requests under way at once; the rest waits, so what was asked for last is not behind a long queue. */
const MAX_REQUESTS = 2;
/** How long after a failed request the blobs still shown are asked for again; it doubles up to the longest. */
const RETRY_MS = 2000;
const RETRY_MAX_MS = 60_000;
/** Most tokens kept beside those in use: a long scroll through a big library would otherwise keep one per photo seen (and copy them all on every batch). */
export const MAX_TOKENS = 3000;

/** How many components show each blob. */
const shown = new Map<string, number>();

/** The tokens with `added` merged in, the oldest dropped past MAX_TOKENS, except those `inUse`. */
export function mergeTokens(tokens: TokenState['tokens'], added: TokenState['tokens'], inUse: (sha: string) => boolean = () => false): TokenState['tokens'] {
  const merged = { ...tokens, ...added };
  const keys = Object.keys(merged);
  if (keys.length <= MAX_TOKENS) return merged;
  const spare = keys.filter((key) => !inUse(key)).sort((a, b) => (merged[a]?.at ?? 0) - (merged[b]?.at ?? 0));
  for (const key of spare.slice(0, keys.length - MAX_TOKENS)) delete merged[key];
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

/** What waits to be asked for, oldest first; `true` is asked for even when nothing shows it (a preload). */
const waiting = new Map<string, boolean>();
/** What is being asked for now. */
const underWay = new Set<string>();
let requests = 0;
/** The next round: its timer and when it is due. */
let round: { timer: ReturnType<typeof setTimeout>; due: number } | null = null;
let retryMs = RETRY_MS;

export const useThumbTokenStore = create<TokenState>()(
  devtools(
    (set, get) => {
      const schedule = (wait: number) => {
        const due = Date.now() + wait;
        if (round && round.due <= due) return;
        if (round) clearTimeout(round.timer); // a new tile does not wait for a retry that is far off
        const timer = setTimeout(() => {
          round = null;
          send();
        }, wait);
        round = { timer, due };
      };
      const send = () => {
        while (requests < MAX_REQUESTS && waiting.size > 0) {
          const batch: string[] = [];
          for (const [sha, always] of [...waiting].reverse()) {
            if (batch.length === BATCH) break;
            waiting.delete(sha);
            if ((always || shown.has(sha)) && !isFresh(get().tokens[sha])) batch.push(sha);
          }
          if (batch.length > 0) ask(batch);
        }
      };
      const ask = (batch: string[]) => {
        requests += 1;
        batch.forEach((sha) => underWay.add(sha));
        fetchBlobTokens(batch)
          .then(
            (tokens) => {
              const at = Date.now();
              retryMs = RETRY_MS;
              set((s) => ({ tokens: mergeTokens(s.tokens, Object.fromEntries(Object.entries(tokens).map(([hash, token]) => [hash, { token, at }])), (sha) => shown.has(sha)) }), false, 'request');
              return 0;
            },
            () => {
              // Without this a tile that stays on screen would keep its blurred placeholder for good.
              for (const sha of batch) if (shown.has(sha) && !waiting.has(sha)) waiting.set(sha, false);
              const wait = retryMs;
              retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
              return wait;
            },
          )
          .then((wait) => {
            requests -= 1;
            batch.forEach((sha) => underWay.delete(sha));
            if (waiting.size > 0) schedule(wait);
          })
          .catch(() => undefined);
      };
      return {
        tokens: {},
        request: (sha) => {
          if (isFresh(get().tokens[sha]) || underWay.has(sha)) return;
          const always = waiting.get(sha) === true || !shown.has(sha);
          waiting.delete(sha); // asked for again: it goes to the front
          waiting.set(sha, always);
          schedule(16);
        },
      };
    },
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
    if (!sha) return;
    shown.set(sha, (shown.get(sha) ?? 0) + 1);
    return () => {
      const left = (shown.get(sha) ?? 1) - 1;
      if (left > 0) shown.set(sha, left);
      else shown.delete(sha);
    };
  }, [sha]);
  useEffect(() => {
    if (sha && !fresh) useThumbTokenStore.getState().request(sha);
  }, [sha, fresh]);
  return fresh || keepStale ? entry?.token : undefined;
}
