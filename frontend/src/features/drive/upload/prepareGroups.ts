/**
 * @file prepareGroups.ts
 * @description Sorts the files of an upload by the folder they were dropped into, with the folder paths each group needs, and makes those folders in requests of a size the server accepts.
 * Used by: the upload manager.
 */
import type { ensureFolders } from '@/api/uploadsApi';
import type { UploadTask } from '@/stores/uploadStore';

/** Folder paths per request (the server accepts 5,000). */
const ENSURE_CHUNK = 1000;

/** Where a pick goes. */
export interface UploadTarget {
  workspace: string;
  /** The folder id; '' is the workspace root. */
  parent: string;
}

export interface PrepareGroup {
  workspace: string;
  /** The folder the files were dropped in. */
  parent: string;
  tasks: UploadTask[];
  /** Makes the folders and returns the id of each path. */
  ensure: (request: typeof ensureFolders) => Promise<Record<string, string>>;
}

/** `extra` holds folders of a pick that no file may need: empty ones are made too. */
export function prepareGroups(tasks: readonly UploadTask[], extra?: { dirs: readonly string[]; target: UploadTarget }): PrepareGroup[] {
  const groups = new Map<string, { target: UploadTarget; dirs: Set<string>; tasks: UploadTask[] }>();
  const groupOf = (target: UploadTarget) => {
    const key = `${target.workspace}|${target.parent}`;
    const group = groups.get(key) ?? { target, dirs: new Set<string>(), tasks: [] };
    groups.set(key, group);
    return group;
  };
  for (const task of tasks) {
    const group = groupOf({ workspace: task.workspace, parent: task.rootParent });
    group.tasks.push(task);
    if (task.dir) group.dirs.add(task.dir);
  }
  if (extra && extra.dirs.length > 0) for (const dir of extra.dirs) groupOf(extra.target).dirs.add(dir);

  return [...groups.values()].map(({ target, dirs, tasks: members }) => ({
    workspace: target.workspace,
    parent: target.parent,
    tasks: members,
    ensure: async (request) => {
      const paths = [...dirs];
      const folders: Record<string, string> = {};
      for (let i = 0; i < paths.length; i += ENSURE_CHUNK) Object.assign(folders, await request(target.workspace, target.parent, paths.slice(i, i + ENSURE_CHUNK)));
      return folders;
    },
  }));
}
