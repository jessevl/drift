/**
 * @file LinkedAccessDialog.tsx
 * @description Where a workspace owner chooses which members see a linked folder. Owners always see it; the default is owners only. Opened from the folder's toolbar, which only owners get.
 * Used by: the linked-folder view.
 */
import { useEffect, useState } from 'react';
import { Modal, ModalFooter, toastError, toastSuccess } from '@frameer/components';
import { fetchLinkedAccess, saveLinkedAccess } from '@/api/linkedApi';
import { fetchMembers, type Member } from '@/api/membersApi';

interface DialogProps {
  workspace: string;
  name: string;
  onClose: () => void;
}

export function LinkedAccessDialog({ workspace, name, onClose }: DialogProps) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([fetchMembers(workspace), fetchLinkedAccess(workspace, name)]).then(
      ([people, users]) => {
        if (!live) return;
        setMembers(people.filter((m) => m.role !== 'owner'));
        setChosen(new Set(users));
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [workspace, name]);

  const toggle = (user: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(user)) next.delete(user);
      else next.add(user);
      return next;
    });

  const save = async () => {
    setSaving(true);
    try {
      await saveLinkedAccess(workspace, name, [...chosen]);
      toastSuccess(`Saved who can see ${name}`);
      onClose();
    } catch (error) {
      toastError(error instanceof Error && error.message ? error.message : 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={`Who can see ${name}`} size="md" mobileFullScreen={false} footer={<ModalFooter onCancel={onClose} onSubmit={() => void save()} submitLabel="Save" submitDisabled={members === null || failed} isSubmitting={saving} />}>
      <p className="mb-3 text-sm text-[var(--ink-2)]">Workspace owners always see this folder. Choose which other members can open it. Nobody can change anything in it.</p>
      {failed ? (
        <p role="alert" className="text-sm text-[var(--ink-2)]">
          Could not load the members.
        </p>
      ) : members === null ? (
        <p role="status" className="text-sm text-[var(--ink-2)]">
          Loading…
        </p>
      ) : members.length === 0 ? (
        <p className="text-sm text-[var(--ink-2)]">This workspace has no other members.</p>
      ) : (
        <ul aria-label="Members" className="flex flex-col gap-1">
          {members.map((member) => (
            <li key={member.user}>
              <label className="flex min-h-9 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-[var(--hover)]">
                <input type="checkbox" checked={chosen.has(member.user)} onChange={() => toggle(member.user)} />
                <span className="min-w-0 flex-1 truncate text-sm text-[var(--ink)]">{member.name || member.email}</span>
                {member.name ? <span className="truncate text-[12px] text-[var(--ink-2)]">{member.email}</span> : null}
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
