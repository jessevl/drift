/**
 * @file WorkspaceSection.tsx
 * @description The workspaces block of the account menu: the person's workspaces to switch between (the open one marked, the role beside each) and "New workspace".
 * Ported from planneer@a73f6b2:frontend/src/components/workspace/WorkspaceSwitcher.tsx (the menu body; the button and its popover are now Frameer's RailAccount).
 * Used by: AccountMenu (the rail's account button and the phone's account sheet).
 */
import { Check, Plus } from '@/items/icons/lucide';
import { selectCurrentWorkspace, selectWorkspaces, useWorkspaceStore, type WorkspaceWithRole } from '@/stores/workspaceStore';

export function WorkspaceAvatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[var(--radius-tree)] bg-[var(--coral-soft)] text-xs font-semibold text-[var(--coral-ink)]"
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

const ROLE_LABEL: Record<WorkspaceWithRole['role'], string> = { owner: 'Owner', admin: 'Admin', member: '' };

export function WorkspaceSection({ close, onNew }: { close: () => void; onNew: () => void }) {
  const current = useWorkspaceStore(selectCurrentWorkspace);
  const workspaces = useWorkspaceStore(selectWorkspaces);
  const setCurrent = useWorkspaceStore((s) => s.setCurrentWorkspace);

  return (
    <div>
      <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Workspaces</p>
      <ul aria-label="Workspaces" className="max-h-56 overflow-y-auto">
        {workspaces.map((workspace) => (
          <li key={workspace.id}>
            <button
              type="button"
              aria-current={workspace.id === current?.id ? 'true' : undefined}
              onClick={() => {
                setCurrent(workspace.id);
                close();
              }}
              className={`flex w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 py-1.5 text-left text-sm hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${workspace.id === current?.id ? 'bg-[var(--coral-soft)]' : ''}`}
            >
              <WorkspaceAvatar name={workspace.name} />
              <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]">{workspace.name}</span>
              {ROLE_LABEL[workspace.role] ? <span className="text-xs text-[var(--ink-2)]">{ROLE_LABEL[workspace.role]}</span> : null}
              {workspace.id === current?.id ? <Check className="h-4 w-4 text-[var(--coral-ink)]" aria-hidden="true" /> : null}
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onNew}
        className="flex w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 py-1.5 text-left text-sm text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        New workspace
      </button>
    </div>
  );
}
