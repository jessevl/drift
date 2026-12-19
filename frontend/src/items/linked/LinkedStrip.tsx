/**
 * @file LinkedStrip.tsx
 * @description The linked folders at the top of the Drive root: one tile per folder the person may see, each opening the live listing of that folder on the server's disk. Nothing renders when the server links no folders, or none is shared with this person.
 * Used by: the Drive stage (workspace root).
 */
import { useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { useLinkedStore } from '@/stores/linkedStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { LINKED_READ_ONLY, type LinkedFolder } from '@/api/linkedApi';
import { LinkedMark } from './LinkedMark';

const NONE: readonly LinkedFolder[] = [];

export function LinkedStrip() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const folders = useLinkedStore((s) => (s.workspace === workspace ? s.folders : NONE));
  const load = useLinkedStore((s) => s.load);
  useEffect(() => {
    if (workspace) void load(workspace);
  }, [workspace, load]);

  if (folders.length === 0) return null;
  return (
    <nav aria-label="Linked folders" data-testid="linked-strip" className="flex flex-wrap gap-2 px-[18px] pb-1 pt-3">
      {folders.map((folder) => (
        <Link
          key={folder.name}
          to="/drive/linked/$name"
          params={{ name: folder.name }}
          search={{ path: '' }}
          title={LINKED_READ_ONLY}
          className="flex h-12 min-w-[180px] items-center gap-2.5 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        >
          <LinkedMark />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{folder.name}</span>
            <span className="block truncate text-[11.5px] font-normal text-[var(--ink-2)]">On the server</span>
          </span>
        </Link>
      ))}
    </nav>
  );
}
