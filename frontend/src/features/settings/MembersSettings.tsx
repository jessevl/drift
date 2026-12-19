/**
 * @file MembersSettings.tsx
 * @description Settings › Members: how many people and of which role (statistics tiles), everyone in the open workspace as rows of Frameer's settings kit with their role on the right, and for its owner an Invite row (by the e-mail address of a registered user) and, per person, a row that opens in place to the role and Remove; then the Danger zone (WorkspaceDangerZone).
 * Ported from planneer@a73f6b2:frontend/src/components/settings/sections/WorkspaceMembersSettings.tsx
 *
 * Only the owner manages members.
 * Used by: the settings page.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Select, toastError, toastSuccess } from '@frameer/components';
import { FIELD, Group, Note, ROW_BUTTON, Row, SAVE_BUTTON, SelectRow, StatTile, StatTiles } from '@frameer/settings';
import { fetchMembers, inviteMember, removeMember, setMemberRole, type Member, type MemberRole } from '@/api/membersApi';
import { ManagedByYard } from '@frameer/shell/ManagedParts';
import { useSuiteInfo, useSuiteMe } from '@/stores/suiteStore';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { WorkspaceDangerZone } from './WorkspaceDangerZone';

const ROLE_OPTIONS = [
  { value: 'member', label: 'Member' },
  { value: 'admin', label: 'Admin' },
];

const ROLE_WORDS: Record<MemberRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

/** The person's initial on a neutral round tile. */
function Initial({ member }: { member: Member }) {
  return (
    <span aria-hidden="true" className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-[var(--paper-3)] text-xs font-medium text-[var(--ink-2)]">
      {(member.name || member.email || '?').charAt(0).toUpperCase()}
    </span>
  );
}

export function MembersSettings() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspace);
  const me = useAuthStore((s) => s.user?.id);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const emailId = useId();
  const suite = useSuiteInfo();
  const household = useSuiteMe().household;
  // The household workspace's people and roles are Yard's (they follow the matrix); other workspaces stay Drift's own.
  const yardPeople = suite.managed && household !== '' && workspace?.id === household;
  const isOwner = workspace?.role === 'owner';
  const workspaceId = workspace?.id;

  const reload = useCallback(async () => {
    if (!workspaceId) return;
    try {
      setMembers(await fetchMembers(workspaceId));
    } catch {
      setMembers([]);
      toastError('Could not load the members');
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    let current = true;
    fetchMembers(workspaceId)
      .then((loaded) => current && setMembers(loaded))
      .catch(() => {
        if (!current) return;
        setMembers([]);
        toastError('Could not load the members');
      });
    return () => {
      current = false;
    };
  }, [workspaceId]);

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId || email.trim() === '') return;
    setBusy(true);
    try {
      await inviteMember(workspaceId, email, role);
      toastSuccess(`${email.trim()} added`);
      setEmail('');
      setInviting(false);
      await reload();
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not invite this person'));
    } finally {
      setBusy(false);
    }
  };

  const change = async (member: Member, next: 'member' | 'admin') => {
    try {
      await setMemberRole(member.id, next);
      setMembers((current) => current?.map((m) => (m.id === member.id ? { ...m, role: next } : m)) ?? current);
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not change the role'));
    }
  };

  const remove = async (member: Member) => {
    try {
      await removeMember(member.id);
      setMembers((current) => current?.filter((m) => m.id !== member.id) ?? current);
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not remove this person'));
    }
  };

  if (!workspace) return <Note>Open a workspace first.</Note>;

  const count = (role: MemberRole) => members?.filter((m) => m.role === role).length ?? 0;
  return (
    <div className="space-y-6" data-testid="members-settings">
      {suite.managed ? <ManagedByYard href={`${suite.yardUrl}/people`} /> : null}
      {members && members.length > 0 ? (
        <StatTiles label="People in this workspace">
          <StatTile line="people" label="People" value={members.length.toLocaleString()} hint={workspace.name} testId="members-count" />
          <StatTile line="crown" label="Owner and admins" value={(count('owner') + count('admin')).toLocaleString()} hint="Manage the workspace" />
          <StatTile line="user" label="Members" value={count('member').toLocaleString()} hint="Work in it" />
        </StatTiles>
      ) : null}

      <Group title="Members" testId="members-list">
        {members === null ? (
          <Row line="people" label="Loading…" />
        ) : (
          members.map((member) => {
            const you = member.user === me;
            const manageable = isOwner && !you && member.role !== 'owner' && !yardPeople;
            const name = member.name || member.email || 'Unknown';
            const label = (
              <>
                {name}
                {you ? <span className="ml-1 text-xs text-[var(--ink-2)]">(you)</span> : null}
              </>
            );
            const hint = member.name && member.email ? member.email : undefined;
            return manageable ? (
              <Row key={member.id} lead={<Initial member={member} />} label={label} hint={hint} value={ROLE_WORDS[member.role]} name={`Change ${name}`} testId="member-row">
                <SelectRow label={`Role of ${name}`} options={ROLE_OPTIONS} value={member.role} onChange={(value) => void change(member, value === 'admin' ? 'admin' : 'member')} />
                <div className="flex justify-end">
                  <button type="button" className={ROW_BUTTON} onClick={() => void remove(member)} aria-label={`Remove ${name}`}>
                    Remove
                  </button>
                </div>
              </Row>
            ) : (
              <Row key={member.id} lead={<Initial member={member} />} label={label} hint={hint} value={ROLE_WORDS[member.role]} testId="member-row" />
            );
          })
        )}
        {yardPeople ? (
          <Row line="invite" label="Add person in Yard" href={`${suite.yardUrl}/people`} external />
        ) : isOwner ? (
          <Row line="invite" label="Invite" hint="They need an account on this server first" open={inviting} onOpenChange={setInviting} testId="invite-row">
            <form onSubmit={(event) => void invite(event)} className="space-y-2" aria-label="Invite">
              <label htmlFor={emailId} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
                E-mail address
              </label>
              <input id={emailId} type="email" className={FIELD} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="colleague@example.com" />
              <div className="flex items-center justify-end gap-2">
                <Select aria-label="Role of the invited person" value={role} onChange={(value) => setRole(value === 'admin' ? 'admin' : 'member')} size="sm" options={ROLE_OPTIONS} />
                <button type="submit" className={SAVE_BUTTON} disabled={busy || email.trim() === ''}>
                  {busy ? 'Inviting…' : 'Invite'}
                </button>
              </div>
            </form>
          </Row>
        ) : null}
      </Group>

      {members ? <WorkspaceDangerZone workspace={workspace} members={members} onTransferred={() => void reload()} /> : null}
    </div>
  );
}
