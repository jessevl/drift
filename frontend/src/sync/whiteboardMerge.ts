/**
 * @file whiteboardMerge.ts
 * @description Element-level merging of whiteboard documents, with the rule the server applies to element patches
 * (Excalidraw's reconcile: the higher `version` wins, on equal versions the lower `versionNonce`), so a client and the
 * server that see the same elements end in the same state whatever the order.
 * Based on backend/internal/patch/whiteboard.go
 *
 * A whiteboard document is `{ elements: { <id>: element }, appState, files }`; documents travel as JSON strings.
 * Used by: the sync engine (sync operations, remote handlers).
 */
import { deepEqual } from './blockMerge';

interface ElementOrder {
  version?: number;
  versionNonce?: number;
}

type Elements = Record<string, unknown>;

interface WhiteboardDoc {
  elements: Elements;
  appState: unknown;
  files: Record<string, unknown>;
  /** Any other top-level keys, kept as they came. */
  rest: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses a whiteboard document string; a missing or invalid one is an empty board. */
export function parseWhiteboard(doc: string | null | undefined): WhiteboardDoc {
  let parsed: unknown = null;
  if (doc) {
    try {
      parsed = JSON.parse(doc);
    } catch {
      parsed = null;
    }
  }
  const { elements, appState, files, ...rest } = isRecord(parsed) ? parsed : ({} as Record<string, unknown>);
  return {
    elements: isRecord(elements) ? elements : {},
    appState: appState ?? {},
    files: isRecord(files) ? files : {},
    rest,
  };
}

function serializeWhiteboard(doc: WhiteboardDoc): string {
  return JSON.stringify({ ...doc.rest, elements: doc.elements, appState: doc.appState, files: doc.files });
}

function orderOf(element: unknown): ElementOrder {
  return isRecord(element) ? (element as ElementOrder) : {};
}

/** Whether the incoming element replaces the stored one: the higher version, or on a tie the lower nonce. */
export function incomingElementWins(stored: unknown, incoming: unknown): boolean {
  const a = orderOf(stored);
  const b = orderOf(incoming);
  const storedVersion = a.version ?? 0;
  const incomingVersion = b.version ?? 0;
  if (incomingVersion !== storedVersion) return incomingVersion > storedVersion;
  return (b.versionNonce ?? 0) < (a.versionNonce ?? 0);
}

/**
 * Merges the device's whiteboard with the server's. `lastSynced` is the board as of the last sync: a local app state
 * that differs from it is a pending local change and wins; otherwise the server's app state is taken.
 * `hadLocalChanges` tells whether the merged board still differs from the server's, that is, has to be pushed.
 */
export function mergeWhiteboardDocs(
  local: string | null,
  remote: string | null,
  lastSynced: string | null,
): { merged: string; hadLocalChanges: boolean } {
  const l = parseWhiteboard(local);
  const r = parseWhiteboard(remote);
  const base = parseWhiteboard(lastSynced);

  const elements: Elements = { ...r.elements };
  for (const [id, element] of Object.entries(l.elements)) {
    if (!(id in elements) || incomingElementWins(elements[id], element)) elements[id] = element;
  }

  const localAppStateChanged = !deepEqual(l.appState, base.appState);
  const merged: WhiteboardDoc = {
    elements,
    appState: localAppStateChanged ? l.appState : r.appState,
    files: { ...r.files, ...l.files },
    rest: { ...r.rest, ...l.rest },
  };

  const hadLocalChanges = !deepEqual(merged.elements, r.elements) || !deepEqual(merged.appState, r.appState);
  return { merged: serializeWhiteboard(merged), hadLocalChanges };
}

/** The body of an element patch: changed elements, removed ids, a changed app state and images the board did not have. */
export interface ElementChanges {
  elements: Elements;
  deleted: string[];
  appState?: unknown;
  files?: Elements;
}

/** What changed between two versions of a whiteboard, as the body of an element patch. */
export function extractChangedElements(
  oldDoc: string | null,
  newDoc: string | null,
): ElementChanges {
  const before = parseWhiteboard(oldDoc);
  const after = parseWhiteboard(newDoc);
  const elements: Elements = {};

  for (const [id, element] of Object.entries(after.elements)) {
    if (!(id in before.elements) || !deepEqual(before.elements[id], element)) elements[id] = element;
  }
  // An element missing from `newDoc` is not a deletion: the canvas keeps deleted elements as tombstones (`isDeleted`
  // with a bumped version), which travel as ordinary changed elements. A missing one is an element this device has not
  // received yet, and sending it as deleted would erase another device's drawing.
  const deleted: string[] = [];
  const files: Elements = {};
  for (const [id, file] of Object.entries(after.files)) {
    if (!(id in before.files)) files[id] = file;
  }
  const result: ElementChanges = { elements, deleted };
  if (Object.keys(files).length > 0) result.files = files;
  if (!deepEqual(before.appState, after.appState)) result.appState = after.appState;
  return result;
}

/** True when an element patch has anything to send. */
export function hasElementChanges(changes: ElementChanges): boolean {
  return Object.keys(changes.elements).length > 0 || changes.deleted.length > 0 || changes.appState !== undefined || Object.keys(changes.files ?? {}).length > 0;
}

/** Applies an element patch to a whiteboard document the way the server does (used to track what the server holds). */
export function applyElementPatch(
  doc: string | null,
  patch: { elements?: Elements; deleted?: string[]; appState?: unknown; files?: Elements },
): string {
  const board = parseWhiteboard(doc);
  for (const [id, file] of Object.entries(patch.files ?? {})) {
    if (!(id in board.files)) board.files[id] = file;
  }
  for (const [id, element] of Object.entries(patch.elements ?? {})) {
    if (!(id in board.elements) || incomingElementWins(board.elements[id], element)) board.elements[id] = element;
  }
  for (const id of patch.deleted ?? []) {
    const stored = board.elements[id];
    board.elements[id] = isRecord(stored) ? { ...stored, isDeleted: true } : { id, type: 'rectangle', version: 0, versionNonce: 0, isDeleted: true };
  }
  if (patch.appState !== undefined) board.appState = patch.appState;
  return serializeWhiteboard(board);
}
