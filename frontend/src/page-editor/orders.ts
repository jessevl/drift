/**
 * @file orders.ts
 * @description The stored `meta.order` of each block when a page is written back: the orders it was stored with are kept wherever the
 * blocks still come in that order (a page whose orders have gaps keeps them), and only blocks that are new or moved get a new one.
 * The sync engine sends a block whose order changed as an order patch (sync/blockDiff), so renumbering a whole page on its first save
 * would send every block.
 * Used by: adapter (slateToBlockMap).
 */

/** The longest run of strictly increasing values in `values` (undefined never counts), as a set of its indexes. */
function increasingRun(values: ReadonlyArray<number | undefined>): Set<number> {
  // Patience sorting: tails[k] is the index ending the best run of length k + 1 found so far.
  const tails: number[] = [];
  const before = new Array<number>(values.length).fill(-1);
  values.forEach((value, index) => {
    if (value === undefined) return;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      const at = tails[mid];
      if (at !== undefined && (values[at] ?? 0) < value) low = mid + 1;
      else high = mid;
    }
    before[index] = low > 0 ? (tails[low - 1] ?? -1) : -1;
    tails[low] = index;
  });
  const kept = new Set<number>();
  for (let index = tails[tails.length - 1] ?? -1; index >= 0; index = before[index] ?? -1) kept.add(index);
  return kept;
}

/**
 * The orders for blocks in document order, given each one's stored order (undefined for a new block). The longest run of stored
 * orders that still increases keeps its values; every other block takes the next free number after the block before it, and a kept
 * block is moved up only when that run of new numbers reaches it. The result always increases strictly.
 */
export function assignOrders(stored: ReadonlyArray<number | undefined>): number[] {
  const kept = increasingRun(stored.map((order) => (order !== undefined && Number.isFinite(order) ? order : undefined)));
  const out: number[] = [];
  let last = -1;
  stored.forEach((order, index) => {
    const next = kept.has(index) && order !== undefined && order > last ? order : last + 1;
    out.push(next);
    last = next;
  });
  return out;
}
