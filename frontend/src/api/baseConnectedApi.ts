/**
 * @file baseConnectedApi.ts
 * @description What connects a record to the rest of Drift (docs/api/bases.md, Comments and Connected records): its comment thread, the open-comment counts of a base, the tasks made from it, long-text mentions, the records whose page cells point at a page, and the realtime topic of a base's threads.
 * Used by: the record panel (comments, tasks, long-text mentions), the comment badges of the grid and cards, the page side panel ("In bases").
 */
import { pb } from './client';

/** One comment of a record's thread. A mention is a token `@[Name](user:<id>)`, a page link `@[Title](item:<id>)`. */
export interface RowComment {
  id: string;
  row: string;
  author: string;
  body: string;
  mentions: string[];
  /** '' or the time it was resolved. */
  resolved: string;
  resolvedBy: string;
  /** '' or the time of the last edit. */
  edited: string;
  created: string;
}

/** A task made from a record. */
export interface RowTask {
  id: string;
  title: string;
  completed: boolean;
  dueDate: string;
  assignee: string;
  list: string;
  listName: string;
}

/** A record whose page or item cell points at an item. */
export interface LinkedRow {
  base: string;
  baseName: string;
  row: string;
  title: string;
  field: string;
  fieldName: string;
}

const rowPath = (baseId: string, rowId: string) => `/api/bases/${encodeURIComponent(baseId)}/rows/${encodeURIComponent(rowId)}`;

export async function fetchComments(baseId: string, rowId: string): Promise<RowComment[]> {
  const res = await pb.send<{ comments: RowComment[] }>(`${rowPath(baseId, rowId)}/comments`, { method: 'GET' });
  return res.comments;
}

export async function addComment(baseId: string, rowId: string, body: string): Promise<RowComment> {
  const res = await pb.send<{ comment: RowComment }>(`${rowPath(baseId, rowId)}/comments`, { method: 'POST', body: { body } });
  return res.comment;
}

/** Edits the text of your own comment, or resolves or reopens any comment. */
export async function editComment(baseId: string, rowId: string, commentId: string, change: { body?: string; resolved?: boolean }): Promise<RowComment> {
  const res = await pb.send<{ comment: RowComment }>(`${rowPath(baseId, rowId)}/comments/${encodeURIComponent(commentId)}`, { method: 'PATCH', body: change });
  return res.comment;
}

export async function deleteComment(baseId: string, rowId: string, commentId: string): Promise<void> {
  await pb.send(`${rowPath(baseId, rowId)}/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE' });
}

/** The number of open comments of each record of the base that has any. */
export async function fetchCommentCounts(baseId: string): Promise<Record<string, number>> {
  const res = await pb.send<{ counts: Record<string, number> }>(`/api/bases/${encodeURIComponent(baseId)}/comments/counts`, { method: 'GET' });
  return res.counts;
}

export async function fetchRowTasks(baseId: string, rowId: string): Promise<RowTask[]> {
  const res = await pb.send<{ tasks: RowTask[] }>(`${rowPath(baseId, rowId)}/tasks`, { method: 'GET' });
  return res.tasks;
}

/** Tells the members newly mentioned with "@Name" in a long-text cell; answers who was told. */
export async function notifyCellMentions(baseId: string, rowId: string, field: string, users: string[]): Promise<string[]> {
  const res = await pb.send<{ notified: string[] }>(`${rowPath(baseId, rowId)}/mentions`, { method: 'POST', body: { field, users } });
  return res.notified;
}

export async function fetchLinkedRows(itemId: string): Promise<LinkedRow[]> {
  const res = await pb.send<{ rows: LinkedRow[] }>(`/api/items/${encodeURIComponent(itemId)}/base-rows`, { method: 'GET' });
  return res.rows;
}

/** Calls back when a comment of the base is added, changed or deleted (`comments/<baseId>`). */
export function subscribeToComments(baseId: string, callback: (message: { row: string; action: string }) => void): () => void {
  const unsubscribe = pb.realtime.subscribe(`comments/${baseId}`, (data: unknown) => callback(data as { row: string; action: string }));
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}
