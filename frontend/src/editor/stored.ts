/**
 * @file stored.ts
 * @description The shapes of a stored page: a map from block id to block, each block holding its Slate elements in `value`. The
 * format comes from Yoopta, the editor Drift had first; the server, the sync engine, the exports and every stored page use it, so it stays.
 * Used by: the editor's shared parts (setup/, plugins/table, ai/) and page-editor's save guard.
 */
import type { Descendant } from 'slate';

/** A Slate element of a block, with its id and its type's props. */
export interface StoredElement<K extends string = string, P = Record<string, unknown>> {
  id: string;
  type: K;
  children: Descendant[];
  props?: P;
}

export interface StoredBlock {
  id: string;
  type: string;
  meta: { order: number; depth: number; align?: 'left' | 'center' | 'right' };
  value: Array<Descendant | StoredElement>;
}

/** A page's blocks by id. */
export type StoredPage = Record<string, StoredBlock>;
