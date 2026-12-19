/**
 * @file peopleApi.ts
 * @description The members of a workspace with their display names, for the avatars in listings and the People filter.
 * Based on planneer@a73f6b2:frontend/src/stores/workspaceStore.ts (the member queries)
 *
 * This reads names only; invites and roles are in membersApi.
 * Used by: the people store.
 */
import { fetchMembers } from './membersApi';

export interface Person {
  id: string;
  name: string;
}

/**
 * The people in a workspace, from the members endpoint: the users collection only lets a person read themselves, so
 * the other members' names (who changed a file, who made a version) come from the server's own join.
 */
export async function fetchPeople(workspace: string): Promise<Person[]> {
  const members = await fetchMembers(workspace);
  return members.filter((member) => member.user !== '').map((member) => ({ id: member.user, name: member.name || member.email || 'Someone' }));
}
