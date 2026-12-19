/**
 * @file compassApi.ts
 * @description Drift's AI features, served by Drift's own server, which asks Compass (the suite's local AI companion service; the browser never talks to it): which features may show, search by meaning and by picture, chosen blocks of a page rewritten (streamed), and Settings › Compass for the server owner. Every failure is "no AI result this time": callers show nothing, never an error, except in Settings.
 * Based on docs/api/compass.md
 * Used by: the Compass store, the Info panel, the palette, Photos' search, the page editor's AI menu, Settings › Compass.
 */
import { pb } from './client';
import type { SearchHit } from './searchApi';

/** The features of this round. */
export type AiFeature = SwitchFeature | WriteFeature;

/** The features Settings › Compass lists (each with its switch; faces per workspace). */
export type SwitchFeature = 'pictures' | 'meaning' | 'rewrite' | 'faces';

/** The page editor's AI panel beside the rewrites: POST /api/compass/write's kinds. */
export type WriteKind = 'translate' | 'keypoints' | 'continue' | 'list' | 'todo' | 'table';

/** The features of those kinds, one per Compass task (translate, summary, continue, reshape: list, to-dos and table are one); each shows when Compass has its task. */
export type WriteFeature = 'translate' | 'keypoints' | 'continue' | 'reshape';

/** What a rewrite or a write gives back: one text per block (a rewrite, a translation), or the new blocks' texts (a summary; key points: the sentence, then the points). */
export interface AiResult {
  blocks: string[];
  /** A table's rows, the header first. */
  rows?: string[][];
  model: string;
}

/** The rewrites of the page editor's AI menu, as Compass names them. */
export type RewriteMode = 'fix' | 'shorter' | 'simpler' | 'formal' | 'casual' | 'summarize';

export interface MeaningHit extends SearchHit {
  score: number;
}

export interface CompassProgress {
  done: number;
  total: number;
}

export interface CompassSettings {
  url: string;
  tokenSet: boolean;
  /** Set by the server's environment (Yard): shown filled and locked. */
  locked: boolean;
  state: 'off' | 'connected' | 'loading' | 'unreachable';
  error: string;
  version?: string;
  device?: string;
  models?: Record<string, string>;
  loading?: Array<{ name: string; model: string; stage: string; progress: number }>;
  features: Array<{ id: SwitchFeature; on: boolean; supported: boolean; switch: boolean }>;
  progress?: Partial<Record<SwitchFeature, CompassProgress>>;
  night: { start: number; end: number };
}

const query = (workspace: string, extra: Record<string, string> = {}) => ({ workspace, ...extra });

/** The features that may show, and whether Compass is configured but not ready yet (ask again soon). */
export async function fetchAiFeatures(): Promise<{ features: AiFeature[]; pending: boolean }> {
  const body = await pb.send<{ features: AiFeature[]; pending?: boolean }>('/api/compass', { requestKey: null });
  return { features: body.features, pending: body.pending === true };
}

export async function searchByMeaning(workspace: string, q: string, kind: 'meaning' | 'pictures', limit: number, signal?: AbortSignal): Promise<MeaningHit[]> {
  const body = await pb.send<{ items: MeaningHit[] }>('/api/compass/search', { query: query(workspace, { q, kind, limit: String(limit) }), requestKey: null, ...(signal ? { signal } : {}) });
  return body.items;
}

/**
 * Rewrites blocks of text: `onText` gets the text as it is written (blocks separated by blank lines), the promise the
 * blocks, one for each block sent (summarize: one).
 */
export function aiRewrite(workspace: string, mode: RewriteMode, blocks: string[], onText: (soFar: string) => void, signal?: AbortSignal): Promise<AiResult> {
  return streamAi(`/api/compass/rewrite?workspace=${encodeURIComponent(workspace)}`, { mode, blocks }, onText, signal);
}

/** The AI panel's other kinds, streamed like a rewrite: Translate (one block per block, in `to`), Key points (the sentence, then the points), Continue writing (one paragraph), List and To-dos (the items), Table (`rows`). */
export function aiWrite(workspace: string, kind: WriteKind, blocks: string[], extra: { to?: string; title?: string }, onText: (soFar: string) => void, signal?: AbortSignal): Promise<AiResult> {
  return streamAi(`/api/compass/write?workspace=${encodeURIComponent(workspace)}`, { kind, blocks, ...extra }, onText, signal);
}

async function streamAi(path: string, body: unknown, onText: (soFar: string) => void, signal?: AbortSignal): Promise<AiResult> {
  const response = await fetch(pb.buildURL(path), {
    method: 'POST',
    headers: { Authorization: pb.authStore.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok || !response.body) throw new Error('No rewrite this time');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let soFar = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf('\n\n');
    while (end >= 0) {
      const event = parseEvent(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\n\n');
      if (!event) continue;
      if (event.name === 'delta') {
        soFar += event.data.text ?? '';
        onText(soFar);
      } else if (event.name === 'done') {
        const out = event.data.blocks;
        if (!Array.isArray(out) || !out.every((b): b is string => typeof b === 'string')) throw new Error('No rewrite this time');
        const rows = Array.isArray(event.data.rows) ? event.data.rows.filter((r): r is string[] => Array.isArray(r) && r.every((c) => typeof c === 'string')) : undefined;
        return { blocks: out, model: event.data.model ?? '', ...(rows ? { rows } : {}) };
      } else if (event.name === 'error') {
        throw new Error(event.data.message ?? 'No rewrite this time');
      }
    }
  }
  throw new Error('No rewrite this time');
}

interface StreamData {
  text?: string;
  blocks?: unknown;
  rows?: unknown[];
  model?: string;
  message?: string;
}

/** One server-sent event of the rewrite stream. Exported for its test. */
export function parseEvent(block: string): { name: string; data: StreamData } | null {
  let name = 'message';
  let data = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) data += line.slice(5).trimStart();
  }
  if (!data) return null;
  try {
    const parsed: unknown = JSON.parse(data);
    return typeof parsed === 'object' && parsed !== null ? { name, data: parsed as StreamData } : null;
  } catch {
    return null;
  }
}

export const fetchCompassSettings = (workspace: string): Promise<CompassSettings> => pb.send('/api/compass/settings', { query: query(workspace), requestKey: null });

export const saveCompassSettings = (workspace: string, patch: { url?: string; token?: string; off?: SwitchFeature[] }): Promise<CompassSettings> =>
  pb.send('/api/compass/settings', { method: 'PUT', query: query(workspace), body: patch, requestKey: null });

export const testCompass = (address?: { url: string; token: string }): Promise<{ ok: boolean; error?: string; version?: string; device?: string; ms?: number }> =>
  pb.send('/api/compass/test', { method: 'POST', body: address ?? {}, requestKey: null });

export const compassCatchUp = (workspace: string): Promise<CompassSettings> => pb.send('/api/compass/catchup', { method: 'POST', query: query(workspace), requestKey: null });

/** Compass's counters for one function or the total of a window (docs/api/compass.md, "AI use"; Compass's `GET /v1/usage`). Every field may be absent from an older Compass. */
export interface CompassCounters {
  requests?: number;
  ok?: number;
  errors?: number;
  cancelled?: number;
  rejected?: number;
  cached?: number;
  items?: number;
  tokens_in?: number;
  tokens_out?: number;
  /** Seconds holding a model slot. */
  compute_s?: number;
  latency?: { count?: number; mean_ms?: number; p50_ms?: number; p95_ms?: number; p99_ms?: number };
}

export interface CompassUsageWindow {
  total?: CompassCounters;
  functions?: Record<string, CompassCounters>;
}

export interface CompassUsage {
  app: string;
  windows: Partial<Record<'24h' | '7d', CompassUsageWindow>>;
}

/** What Drift asked of Compass in the last 24 hours and 7 days (the server owner's; 404 without Compass or from one that does not count). */
export const fetchCompassUsage = (): Promise<CompassUsage> => pb.send('/api/compass/usage', { requestKey: null });
