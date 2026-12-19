/**
 * @file helpers.ts
 * @description What the viewers share that is not a component: the outlined button class and the two ways to fetch a file's bytes (a Range slice, or the whole file).
 * Used by: the viewers and shared.tsx.
 */
export const OUTLINED_LINK = 'inline-flex h-9 items-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

/** Fetches the first `limit` bytes of a file (or all of it when the server ignores Range), as text. */
export async function fetchRange(url: string, start: number, endExclusive: number, signal: AbortSignal): Promise<{ bytes: Uint8Array; total: number | null }> {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${endExclusive - 1}` }, signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const buffer = new Uint8Array(await response.arrayBuffer());
  const range = /\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
  if (response.status === 206) return { bytes: buffer, total: range ? Number(range[1]) : null };
  // A server that answers 200 sent everything: take the wanted slice.
  return { bytes: buffer.slice(start, endExclusive), total: buffer.length };
}

/** Fetches a whole file as an ArrayBuffer (callers check the size first). */
export async function fetchBuffer(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}
