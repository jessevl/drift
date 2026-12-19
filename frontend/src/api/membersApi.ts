/**
 * @file membersApi.ts
 * @description The members of a workspace and their management: list, invite by e-mail address (the server looks the address up; only registered users can be invited), change a role, remove.
 * Ported from planneer@a73f6b2:frontend/src/stores/workspaceStore.ts (inviteMember, removeMember, updateMemberRole) and views/SettingsModal's member list
 *
 * Only the workspace's owner can write memberships (the server's rules); the settings hide the controls from everyone else.
 * Used by: the workspace members settings.
 */
import { pb } from './client';

export type MemberRole = 'owner' | 'admin' | 'member';

export interface Member {
  /** The membership record's id. */
  id: string;
  user: string;
  role: MemberRole;
  name: string;
  email: string;
}

interface MemberRow {
  id: string;
  user: string;
  role: MemberRole;
  expand?: { user?: { name?: string; email?: string } | null };
}

export async function fetchMembers(workspace: string): Promise<Member[]> {
  const rows = await pb.send<MemberRow[]>(`/api/workspaces/${workspace}/members`, {});
  return rows.map((row) => ({ id: row.id, user: row.user, role: row.role, name: row.expand?.user?.name ?? '', email: row.expand?.user?.email ?? '' }));
}

/** Adds the registered user with this e-mail address to the workspace. Rejects with the server's message ("User not found with that email"). */
export async function inviteMember(workspace: string, email: string, role: Exclude<MemberRole, 'owner'>): Promise<void> {
  const user = await pb.send<{ id: string }>('/api/users/lookup', { method: 'POST', body: { email: email.trim() } });
  await pb.collection('workspace_members').create({ user: user.id, workspace, role });
}

export async function setMemberRole(memberId: string, role: Exclude<MemberRole, 'owner'>): Promise<void> {
  await pb.collection('workspace_members').update(memberId, { role });
}

export async function removeMember(memberId: string): Promise<void> {
  await pb.collection('workspace_members').delete(memberId);
}
