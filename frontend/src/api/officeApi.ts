/**
 * @file officeApi.ts
 * @description The document editor's shared endpoints: who is editing (a snapshot plus the realtime push) and creating a blank document. The editor's own lock and save are in builtinOfficeApi.
 * Based on docs/api/office.md
 *
 * Used by: the create menu, the presence store and the built-in editor.
 */
import { pb } from './client';

export interface OfficeEditor {
  user: string;
  name: string;
}

export type OfficeKind = 'docx' | 'xlsx' | 'pptx';

export function createOfficeDocument(input: { workspace: string; parent: string; kind: OfficeKind; name?: string }): Promise<{ id: string; name: string }> {
  return pb.send('/api/items/office/new', { method: 'POST', body: input });
}

/** Which files have an editor open right now, and for whom (the people with a fresh heartbeat), by file id. */
export async function listEditing(workspace: string): Promise<Record<string, OfficeEditor[]>> {
  const out = await pb.send<{ items: Record<string, OfficeEditor[]> }>(`/api/office/editing?workspace=${encodeURIComponent(workspace)}`, { method: 'GET' });
  return out.items;
}

/** One change of who edits a file, as the server pushes it (`presence/office:<workspace>`). */
export interface EditingMessage {
  item: string;
  user: string;
  name: string;
  editing: boolean;
}

/** Subscribes to editing changes of a workspace's files. */
export function subscribeToEditing(workspace: string, callback: (message: EditingMessage) => void): () => void {
  const unsubscribe = pb.realtime.subscribe(`presence/office:${workspace}`, (data: unknown) => callback(data as EditingMessage));
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}
