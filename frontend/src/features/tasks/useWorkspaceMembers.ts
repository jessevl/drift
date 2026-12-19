/**
 * @file useWorkspaceMembers.ts
 * @description The members of the open workspace by user id, for the assignee on board cards and in the task properties. Loaded once per workspace and kept for the session; empty until it arrives, and when `enabled` is false nothing is fetched.
 *
 * Used by: the board cards, the Assignee property.
 */
import { useEffect, useState } from 'react';
import { fetchMembers, type Member } from '@/api/membersApi';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const loaded = new Map<string, Promise<Member[]>>();
/** The members once they are in: a row drawn later reads them on its first render, so it is not drawn a second time when the request answers. */
const ready = new Map<string, ReadonlyMap<string, Member>>();

const NONE: ReadonlyMap<string, Member> = new Map();

export function useWorkspaceMembers(enabled: boolean): ReadonlyMap<string, Member> {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [members, setMembers] = useState<{ workspace: string; byUser: ReadonlyMap<string, Member> } | null>(null);

  useEffect(() => {
    if (!enabled || !workspace || ready.has(workspace)) return;
    let current = true;
    let request = loaded.get(workspace);
    if (!request) {
      request = fetchMembers(workspace);
      loaded.set(workspace, request);
      const of = workspace;
      request.then((rows) => ready.set(of, new Map(rows.map((m) => [m.user, m])))).catch(() => undefined);
      // A failed load is not kept, so the next view tries again.
      request.catch(() => loaded.delete(workspace));
    }
    request
      .then((rows) => current && setMembers({ workspace, byUser: ready.get(workspace) ?? new Map(rows.map((m) => [m.user, m])) }))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [enabled, workspace]);

  if (members?.workspace === workspace) return members.byUser;
  return (enabled && workspace ? ready.get(workspace) : undefined) ?? NONE;
}
