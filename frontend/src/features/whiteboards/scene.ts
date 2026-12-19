/**
 * @file scene.ts
 * @description The whiteboard document and the Excalidraw scene, and the conversions between them. The document is `{ elements: { <id>: element }, appState, files }`: elements keyed by id so the sync engine can patch one element at a time, images as `{ id, mimeType, created, asset: 'asset:<sha>' }` (no bytes), and no app state (zoom and scroll belong to the device, not to the board).
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawFullscreen.tsx (parseInitialScene)
 *
 * The document is the server's own format
 * (see docs/api/patch-realtime.md) and a scene is derived from it. Pure functions, no Excalidraw runtime import.
 * Used by: the whiteboard canvas, its tests, the template instantiation.
 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';

/** An image of the board as the document stores it. */
export interface StoredFile {
  id: string;
  mimeType: string;
  created: number;
  /** `asset:<sha256>`, resolved through the upload queue. */
  asset: string;
}

/** A parsed board. Elements stay as they are stored (tombstones included). */
export interface BoardDoc {
  elements: Record<string, ExcalidrawElement>;
  files: Record<string, StoredFile>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isStoredFile = (value: unknown): value is StoredFile =>
  isRecord(value) && typeof value.id === 'string' && typeof value.mimeType === 'string' && typeof value.asset === 'string' && typeof value.created === 'number';

const isElement = (value: unknown): value is ExcalidrawElement => isRecord(value) && typeof value.id === 'string' && typeof value.type === 'string';

/** Parses a stored document. Anything unreadable is an empty board. */
export function parseBoard(doc: string | null | undefined): BoardDoc {
  let parsed: unknown = null;
  if (doc) {
    try {
      parsed = JSON.parse(doc);
    } catch {
      parsed = null;
    }
  }
  const root = isRecord(parsed) ? parsed : {};
  const elements: Record<string, ExcalidrawElement> = {};
  if (isRecord(root.elements)) {
    for (const [id, element] of Object.entries(root.elements)) if (isElement(element)) elements[id] = element;
  }
  const files: Record<string, StoredFile> = {};
  if (isRecord(root.files)) {
    for (const [id, file] of Object.entries(root.files)) if (isStoredFile(file)) files[id] = file;
  }
  return { elements, files };
}

/** The elements in z-order: by fractional `index`, then by id so equal or missing indices still give one order everywhere. */
export function orderedElements(board: Pick<BoardDoc, 'elements'>): ExcalidrawElement[] {
  return Object.values(board.elements).sort((a, b) => {
    const left = a.index ?? '';
    const right = b.index ?? '';
    if (left !== right) return left < right ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** The document for a scene. Every element is kept, deleted ones as tombstones, so other devices learn of deletions. */
export function boardDocument(elements: readonly ExcalidrawElement[], files: Record<string, StoredFile>): Record<string, unknown> {
  return {
    elements: Object.fromEntries(elements.map((element) => [element.id, element])),
    appState: {},
    files,
  };
}

/** The part of an element that tells whether it changed. Excalidraw bumps both on every change. */
const stamp = (element: ExcalidrawElement): string => `${element.version}:${element.versionNonce}`;

/** Remembers which version of each element the document holds. */
export function stampsOf(elements: readonly ExcalidrawElement[]): Map<string, string> {
  return new Map(elements.map((element) => [element.id, stamp(element)]));
}

/** Whether the scene differs from what `known` remembers: a new, changed or missing element. */
export function sceneChanged(known: ReadonlyMap<string, string>, elements: readonly ExcalidrawElement[]): boolean {
  if (known.size !== elements.length) return true;
  return elements.some((element) => known.get(element.id) !== stamp(element));
}

/** Whether a document has anything drawn on it (a deleted element is not drawing). */
export function isEmptyBoard(board: Pick<BoardDoc, 'elements'>): boolean {
  return Object.values(board.elements).every((element) => element.isDeleted);
}
