/**
 * @file rowLayout.ts
 * @description The column layout of a page (`__rowLayout`, stored next to the blocks): which blocks sit in which column of which group,
 * and the groups' column widths. Pure functions on that data: reading and writing
 * it in the stored document, the grid positions and columns of a group, putting a block into a column or beside another as a column
 * of its own, taking it out (an empty column collapses, a group of one column dissolves), the widths, and following the blocks an
 * edit added or removed (a new block joins the column of the block before it; a block replaced by one other keeps its place).
 *
 * Data model (stored under `__rowLayout` key):
 *   blocks: { [blockId]: { groupId, columnIndex, orderInColumn } }
 *   groups: { [groupId]: { columnCount, columnWidths } }
 *
 * Used by: page-editor's columns (page-editor/columns), setup/content, setup/leadingTitle.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useEditorRowLayout.ts
 */
// ============================================================================
// TYPES
// ============================================================================

export interface ColumnBlockEntry {
  /** Shared ID grouping blocks in the same column layout */
  groupId: string;
  /** Which column (0 = leftmost) */
  columnIndex: number;
  /** Vertical position within the column (0 = top) */
  orderInColumn: number;
}

export interface ColumnGroupMeta {
  columnCount: number;
  /** Fractional widths per column, e.g. [0.5, 0.5] */
  columnWidths: number[];
}

export interface ColumnsMetadata {
  blocks: Record<string, ColumnBlockEntry>;
  groups: Record<string, ColumnGroupMeta>;
}

export interface GridPosition {
  gridRow: number;
  gridColumn: string;
  /** Which group this block belongs to (null if not in a column) */
  groupId: string | null;
  /** True for the last block in content order within a group — renders the flex container */
  isGroupAnchor: boolean;
}

// ============================================================================
// CONSTANTS
// ============================================================================

export const ROW_LAYOUT_KEY = '__rowLayout';
export const MAX_COLUMNS = 4;

// ============================================================================
// HELPERS (pure, exported for tests)
// ============================================================================

export const EMPTY_META: ColumnsMetadata = { blocks: {}, groups: {} };

/** Extract __rowLayout from a parsed content object */
export function extractRowLayout(content: unknown): ColumnsMetadata {
  if (!content || typeof content !== 'object') return EMPTY_META;
  const raw = (content as Record<string, unknown>)[ROW_LAYOUT_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_META;
  const r = raw as Record<string, unknown>;
  return r.blocks && r.groups ? (raw as ColumnsMetadata) : EMPTY_META;
}

/** Merge ColumnsMetadata back into content JSON (returns a new object) */
export function injectRowLayout(
  content: Record<string, unknown>,
  meta: ColumnsMetadata,
): Record<string, unknown> {
  const result = { ...content };
  if (Object.keys(meta.blocks).length === 0) {
    delete result[ROW_LAYOUT_KEY];
  } else {
    result[ROW_LAYOUT_KEY] = meta;
  }
  return result;
}

/**
 * Compute CSS grid positions for all blocks given the column layout.
 *
 * Each column group occupies ONE grid row. The last block in content order
 * within a group is marked as the "anchor" — its renderBlock constructs a
 * flex container that holds all column blocks, achieving true independent
 * vertical stacking (not table-like row alignment).
 */
export function computeGridPositions(
  sortedBlockIds: string[],
  meta: ColumnsMetadata,
): Map<string, GridPosition> {
  const positions = new Map<string, GridPosition>();
  const processed = new Set<string>();
  let gridRow = 1;

  // Pre-build groupId → blockIds[] (in content order) to avoid O(n²) filter-per-group
  const groupBlockMap = new Map<string, string[]>();
  for (const id of sortedBlockIds) {
    const gid = meta.blocks[id]?.groupId;
    if (gid && meta.groups[gid]) {
      let arr = groupBlockMap.get(gid);
      if (!arr) { arr = []; groupBlockMap.set(gid, arr); }
      arr.push(id);
    }
  }

  for (const blockId of sortedBlockIds) {
    if (processed.has(blockId)) continue;

    const entry = meta.blocks[blockId];
    const groupId = entry?.groupId;
    const groupBlockIds = groupId ? groupBlockMap.get(groupId) : undefined;

    if (!groupId || !groupBlockIds) {
      positions.set(blockId, { gridRow, gridColumn: '1 / -1', groupId: null, isGroupAnchor: false });
      gridRow++;
      continue;
    }

    const anchorId = groupBlockIds[groupBlockIds.length - 1];
    for (const id of groupBlockIds) {
      positions.set(id, {
        gridRow,
        gridColumn: '1 / -1',
        groupId,
        isGroupAnchor: id === anchorId,
      });
      processed.add(id);
    }

    gridRow++;
  }

  return positions;
}

/** Get all blocks in a group organized by column, sorted by orderInColumn */
export function getGroupColumns(
  meta: ColumnsMetadata,
  groupId: string,
): Map<number, string[]> {
  const columns = new Map<number, string[]>();
  for (const [blockId, entry] of Object.entries(meta.blocks)) {
    if (entry.groupId === groupId) {
      const column = columns.get(entry.columnIndex) ?? [];
      column.push(blockId);
      columns.set(entry.columnIndex, column);
    }
  }
  for (const [, ids] of columns) {
    ids.sort((a, b) => (meta.blocks[a]?.orderInColumn ?? 0) - (meta.blocks[b]?.orderInColumn ?? 0));
  }
  return columns;
}

/** A new group id (`cg-` and six base-36 characters, as stored today). */
export function makeGroupId(): string {
  return 'cg-' + Math.random().toString(36).slice(2, 8);
}
// ============================================================================
// CHANGES (mutate a copy, see copyMeta)
// ============================================================================

/** A copy of the layout whose `blocks` and `groups` maps can be changed without touching `meta` (entries are replaced, never mutated). */
export function copyMeta(meta: ColumnsMetadata): ColumnsMetadata {
  return { blocks: { ...meta.blocks }, groups: { ...meta.groups } };
}

/** Whether two blocks sit in the same group. */
export function inSameGroup(meta: ColumnsMetadata, a: string, b: string): boolean {
  const ea = meta.blocks[a];
  const eb = meta.blocks[b];
  return !!ea && !!eb && ea.groupId === eb.groupId;
}

/**
 * Put a block into a column (mutates `meta`). Placement: `beforeBlockId` inserts above it (at the top when it is not
 * in the column), `afterBlockId` below it, neither appends at the end. A block that is already in a group leaves it first.
 */
export function insertIntoColumn(
  meta: ColumnsMetadata,
  blockId: string,
  groupId: string,
  columnIndex: number,
  opts?: { afterBlockId?: string; beforeBlockId?: string },
): void {
  if (meta.blocks[blockId]) removeBlockFromGroup(meta, blockId);

  const columnBlocks = Object.entries(meta.blocks)
    .filter(([, e]) => e.groupId === groupId && e.columnIndex === columnIndex)
    .sort(([, a], [, b]) => a.orderInColumn - b.orderInColumn);

  let insertOrder = columnBlocks.length;

  if (opts?.beforeBlockId) {
    const be = meta.blocks[opts.beforeBlockId];
    insertOrder = be && be.groupId === groupId && be.columnIndex === columnIndex ? be.orderInColumn : 0;
  } else if (opts?.afterBlockId) {
    const ae = meta.blocks[opts.afterBlockId];
    if (ae && ae.groupId === groupId && ae.columnIndex === columnIndex) insertOrder = ae.orderInColumn + 1;
  }

  // Shift existing blocks at or after insertOrder down
  for (const [id, e] of columnBlocks) {
    if (e.orderInColumn >= insertOrder) meta.blocks[id] = { ...e, orderInColumn: e.orderInColumn + 1 };
  }

  meta.blocks[blockId] = { groupId, columnIndex, orderInColumn: insertOrder };
}

/**
 * Remove a block from its group; collapse column if empty, dissolve group
 * if only 1 column remains.
 */
export function removeBlockFromGroup(meta: ColumnsMetadata, blockId: string): void {
  const entry = meta.blocks[blockId];
  if (!entry) return;

  const { groupId, columnIndex } = entry;
  delete meta.blocks[blockId];

  // Check if the column is now empty
  const colHasBlocks = Object.values(meta.blocks).some(
    (e) => e.groupId === groupId && e.columnIndex === columnIndex,
  );

  if (!colHasBlocks) {
    const group = meta.groups[groupId];
    if (!group) return;

    // Remove this column: shift higher columns down
    for (const [id, e] of Object.entries(meta.blocks)) {
      if (e.groupId === groupId && e.columnIndex > columnIndex) {
        meta.blocks[id] = { ...e, columnIndex: e.columnIndex - 1 };
      }
    }
    const newWidths = [...group.columnWidths];
    newWidths.splice(columnIndex, 1);
    const newCount = group.columnCount - 1;

    if (newCount <= 1) {
      // Group dissolves — remaining blocks become standalone
      for (const id of Object.keys(meta.blocks)) {
        if (meta.blocks[id]?.groupId === groupId) {
          delete meta.blocks[id];
        }
      }
      delete meta.groups[groupId];
    } else {
      const equalW = +(1 / newCount).toFixed(4);
      meta.groups[groupId] = {
        columnCount: newCount,
        columnWidths: Array(newCount).fill(equalW),
      };
    }
  }

  // Re-number orderInColumn for the remaining blocks in the old column
  const remaining = Object.entries(meta.blocks)
    .filter(([, e]) => e.groupId === groupId && e.columnIndex === columnIndex)
    .sort(([, a], [, b]) => a.orderInColumn - b.orderInColumn);
  remaining.forEach(([id, entry], i) => {
    meta.blocks[id] = { ...entry, orderInColumn: i };
  });
}

/**
 * Puts `draggedId` beside `targetId` as a column of its own (mutates `meta`): it leaves its own group first; beside a block in a group
 * it becomes a new column there (left or right of the target's column, all columns made equal); beside a block in no group the two
 * make a new group of two halves. False when the target's group already has MAX_COLUMNS (the dragged block has left its group by then,
 * the change is dropped then). Callers check `inSameGroup` first: within one group nothing changes.
 */
export function placeBeside(meta: ColumnsMetadata, draggedId: string, targetId: string, side: 'left' | 'right', newGroupId: string = makeGroupId()): boolean {
  const targetEntry = meta.blocks[targetId];
  if (meta.blocks[draggedId]) removeBlockFromGroup(meta, draggedId);

  if (targetEntry) {
    // Target is in an existing group → add a new column
    const groupId = targetEntry.groupId;
    const group = meta.groups[groupId];
    if (!group || group.columnCount >= MAX_COLUMNS) return false;

    const insertCol = side === 'left' ? targetEntry.columnIndex : targetEntry.columnIndex + 1;
    // Shift column indices for columns at or after insertCol
    for (const [id, e] of Object.entries(meta.blocks)) {
      if (e.groupId === groupId && e.columnIndex >= insertCol) meta.blocks[id] = { ...e, columnIndex: e.columnIndex + 1 };
    }
    meta.blocks[draggedId] = { groupId, columnIndex: insertCol, orderInColumn: 0 };
    // Every column gets the same width
    const equalW = +(1 / (group.columnCount + 1)).toFixed(4);
    meta.groups[groupId] = { columnCount: group.columnCount + 1, columnWidths: Array<number>(group.columnCount + 1).fill(equalW) };
    return true;
  }

  // Target is standalone → create new 2-column group
  const [leftId, rightId] = side === 'left' ? [draggedId, targetId] : [targetId, draggedId];
  meta.blocks[leftId] = { groupId: newGroupId, columnIndex: 0, orderInColumn: 0 };
  meta.blocks[rightId] = { groupId: newGroupId, columnIndex: 1, orderInColumn: 0 };
  meta.groups[newGroupId] = { columnCount: 2, columnWidths: [0.5, 0.5] };
  return true;
}

/** The layout with a group's column widths set; unchanged when the group is unknown or the widths do not fit its columns. */
export function withColumnWidths(meta: ColumnsMetadata, groupId: string, columnWidths: number[]): ColumnsMetadata {
  const group = meta.groups[groupId];
  if (!group || columnWidths.length !== group.columnCount) return meta;
  return { blocks: { ...meta.blocks }, groups: { ...meta.groups, [groupId]: { ...group, columnWidths } } };
}

/**
 * The layout after an edit changed the page's blocks from `prevIds` to `nextIds`: one block replaced by one other (a turn-into that
 * remakes the block) hands it its place; removed blocks leave their columns; one new block joins the column of the block before it
 * in the page (`predecessorOf`), unless `skipAutoJoin`. Returns `meta` itself when nothing changed.
 */
export function trackBlockIds(
  meta: ColumnsMetadata,
  prevIds: ReadonlySet<string>,
  nextIds: readonly string[],
  predecessorOf: (blockId: string) => string | undefined,
  skipAutoJoin = false,
): ColumnsMetadata {
  const nextSet = new Set(nextIds);
  const deleted = [...prevIds].filter((id) => !nextSet.has(id));
  const fresh = nextIds.filter((id) => !prevIds.has(id));
  if (deleted.length === 0 && fresh.length === 0) return meta;
  let next: ColumnsMetadata | null = null;
  const draft = () => (next ??= copyMeta(meta));

  // Detect block REPLACEMENT (1 delete + 1 add): e.g. "Turn Into" changes the block type, which may delete the old block and create a
  // new one. Transfer column membership BEFORE the removal to prevent group dissolution.
  const replacedIds = new Set<string>();
  if (deleted.length === 1 && fresh.length === 1) {
    const oldId = deleted[0] ?? '';
    const newId = fresh[0] ?? '';
    const oldEntry = meta.blocks[oldId];
    if (oldEntry) {
      const d = draft();
      d.blocks[newId] = { ...oldEntry };
      delete d.blocks[oldId];
      replacedIds.add(oldId);
      replacedIds.add(newId);
    }
  }

  // Deleted blocks leave the column layout (replaced ones are handled)
  for (const id of deleted) {
    if (!replacedIds.has(id) && (next ?? meta).blocks[id]) removeBlockFromGroup(draft(), id);
  }

  // A single new block joins the column of the block before it
  const newBlockId = fresh[0];
  if (fresh.length === 1 && newBlockId !== undefined && !skipAutoJoin && !replacedIds.has(newBlockId)) {
    const prevBlockId = predecessorOf(newBlockId);
    const prevEntry = prevBlockId ? (next ?? meta).blocks[prevBlockId] : undefined;
    if (prevBlockId && prevEntry) insertIntoColumn(draft(), newBlockId, prevEntry.groupId, prevEntry.columnIndex, { afterBlockId: prevBlockId });
  }
  return next ?? meta;
}
