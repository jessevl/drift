/**
 * @file accountApi.ts
 * @description Deleting a workspace (the owner types its name), handing a workspace to an admin, and deleting the signed-in account (after entering the password again).
 * Used by: the Members and Account settings.
 *
 * An account that owns a workspace shared with other people cannot be deleted; the server answers 409 with the list of
 * those workspaces, which `sharedWorkspacesOf` reads out of the error.
 */
import { ClientResponseError } from 'pocketbase';
import { pb } from './client';

/** A workspace that stops an account from being deleted: it has other members. */
export interface SharedWorkspace {
  id: string;
  name: string;
  /** True for the account's personal workspace: its other members must be removed, it cannot be handed on. */
  personal: boolean;
  /** How many people besides the owner belong to it. */
  others: number;
}

export async function deleteWorkspace(workspaceId: string, name: string): Promise<void> {
  await pb.send(`/api/workspaces/${workspaceId}`, { method: 'DELETE', body: { name } });
}

/** Makes the admin `userId` the owner; the previous owner becomes an admin. */
export async function transferWorkspace(workspaceId: string, userId: string): Promise<void> {
  await pb.send(`/api/workspaces/${workspaceId}/transfer`, { method: 'POST', body: { user: userId } });
}

export async function deleteAccount(password: string): Promise<void> {
  await pb.send('/api/account', { method: 'DELETE', body: { password } });
}

/** The workspaces a failed account deletion names, or an empty list for any other error. */
export function sharedWorkspacesOf(error: unknown): SharedWorkspace[] {
  if (!(error instanceof ClientResponseError) || error.status !== 409) return [];
  const list: unknown = error.response.workspaces;
  if (!Array.isArray(list)) return [];
  const out: SharedWorkspace[] = [];
  for (const entry of list) {
    if (typeof entry === 'object' && entry !== null && 'id' in entry && 'name' in entry) {
      out.push({
        id: String(entry.id),
        name: String(entry.name),
        personal: 'personal' in entry && entry.personal === true,
        others: 'others' in entry && typeof entry.others === 'number' ? entry.others : 0,
      });
    }
  }
  return out;
}
