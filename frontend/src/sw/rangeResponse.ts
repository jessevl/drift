/**
 * @file rangeResponse.ts
 * @description Answers a `Range` request from a cached full response: the 206 slice for a single `bytes=a-b` range, the response itself when there is no range or it cannot be read, and 416 when it lies outside the body. Video and audio elements ask for ranges, and the cache stores whole bodies only.
 * Used by: the service worker.
 */

/** A parsed single byte range; an end of null means "to the end". */
function parseRange(header: string, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return null;
  if (from === '') {
    // "-N": the last N bytes
    const length = Number(to);
    if (length === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(from);
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

export async function respondToRange(cached: Response, rangeHeader: string | null): Promise<Response> {
  if (!rangeHeader || cached.status !== 200) return cached;
  const bytes = await cached.clone().arrayBuffer();
  const range = parseRange(rangeHeader, bytes.byteLength);
  if (range === null) return cached;
  const headers = new Headers(cached.headers);
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${bytes.byteLength}`);
    return new Response(null, { status: 416, headers });
  }
  const slice = bytes.slice(range.start, range.end + 1);
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${bytes.byteLength}`);
  headers.set('Content-Length', String(slice.byteLength));
  headers.set('Accept-Ranges', 'bytes');
  return new Response(slice, { status: 206, statusText: 'Partial Content', headers });
}
