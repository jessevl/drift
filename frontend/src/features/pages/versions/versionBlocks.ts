/**
 * @file versionBlocks.ts
 * @description Compares two versions of a page block by block (by block id and JSON equality of type, depth and content, ignoring the order numbers that shift whenever something is inserted above), and decides when that work goes to a worker.
 * Used by: SnapshotView (the left rules), PageCompare, blockDiff.worker.ts, PageSnapshotOverlay (the scrubber's "Changed in" line).
 */

/** What differs between a version and the current page. */
export interface BlockDiff {
  /** In the version only: removed from the current page since. */
  onlyInVersion: string[];
  /** In the current page only: added since. */
  onlyInCurrent: string[];
  /** In both, with different content. */
  changed: string[];
}

/** Plain-text size above which the comparison runs in a worker (200 KB), so typing in other tabs never stalls. */
export const WORKER_THRESHOLD = 200 * 1024;

type Doc = Record<string, unknown>;

/** JSON with sorted keys, so equal content compares equal whatever the key order. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The part of a block that counts as its content: type, depth and value (not its position, nor ids that are made anew). */
function fingerprint(block: unknown): string {
  if (block === null || typeof block !== 'object') return stable(block);
  const { type, meta, value } = block as { type?: unknown; meta?: { depth?: unknown }; value?: unknown };
  return stable({ type, depth: meta?.depth ?? 0, value });
}

/** True for a key that holds a block (the column layout entry and table row parts are not blocks of their own). */
function isBlockKey(key: string, value: unknown): boolean {
  return !key.startsWith('__') && !key.includes(':') && value !== null && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string';
}

export function diffBlocks(version: Doc, current: Doc): BlockDiff {
  const out: BlockDiff = { onlyInVersion: [], onlyInCurrent: [], changed: [] };
  for (const [id, block] of Object.entries(version)) {
    if (!isBlockKey(id, block)) continue;
    if (!(id in current)) out.onlyInVersion.push(id);
    else if (fingerprint(block) !== fingerprint(current[id])) out.changed.push(id);
  }
  for (const [id, block] of Object.entries(current)) {
    if (isBlockKey(id, block) && !(id in version)) out.onlyInCurrent.push(id);
  }
  return out;
}

/** True when a pair of documents is big enough for the worker. */
export function needsWorker(version: Doc, current: Doc): boolean {
  return JSON.stringify(version).length + JSON.stringify(current).length > WORKER_THRESHOLD;
}

/** The text of a block (its leaf `text` values joined), for a short excerpt. */
export function blockText(block: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node !== null && typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if (typeof record.text === 'string') parts.push(record.text);
      for (const key of ['children', 'value']) walk(record[key]);
    }
  };
  walk((block as { value?: unknown } | null)?.value);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

const orderOf = (doc: Doc, id: string): number => {
  const order = (doc[id] as { meta?: { order?: unknown } } | undefined)?.meta?.order;
  return typeof order === 'number' ? order : Number.MAX_SAFE_INTEGER;
};

/** The first block (top to bottom) that a version changed or added compared with the one before it, else the first it removed. `id` is '' for a removed block, which the version no longer shows. */
export function firstChangedBlock(previous: Doc, version: Doc, diff: BlockDiff): { id: string; excerpt: string; removed: boolean } | null {
  const inVersion = [...diff.changed, ...diff.onlyInCurrent].sort((a, b) => orderOf(version, a) - orderOf(version, b));
  const first = inVersion[0];
  if (first !== undefined) return { id: first, excerpt: blockText(version[first]).slice(0, 60), removed: false };
  const gone = [...diff.onlyInVersion].sort((a, b) => orderOf(previous, a) - orderOf(previous, b))[0];
  return gone === undefined ? null : { id: '', excerpt: blockText(previous[gone]).slice(0, 60), removed: true };
}
