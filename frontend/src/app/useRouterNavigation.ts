/**
 * @file useRouterNavigation.ts
 * @description Programmatic navigation to Drift's routes, and the ids in the current path.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useRouterNavigation.ts
 *
 * Use `<Link>` for navigation in the UI; use these in callbacks (the palette, the create button).
 * Used by: the shell.
 */
import { useLocation, useNavigate, useRouter } from '@tanstack/react-router';
import { folderIdOfPath, itemIdOfPath, type TaskFilter } from './shell/views';

export function useRouterNavigation() {
  const navigate = useNavigate();
  const router = useRouter();
  const { pathname } = useLocation();

  return {
    router,
    pathname,
    goHome: () => navigate({ to: '/' }),
    goToDrive: (folderId?: string) => (folderId ? navigate({ to: '/drive/f/$folderId', params: { folderId } }) : navigate({ to: '/drive' })),
    goToPages: () => navigate({ to: '/pages' }),
    goToTasks: (filter?: TaskFilter) => (filter ? navigate({ to: '/tasks/$filter', params: { filter } }) : navigate({ to: '/tasks' })),
    goToWhiteboards: () => navigate({ to: '/whiteboards' }),
    goToBases: () => navigate({ to: '/bases' }),
    goToItem: (id: string) => navigate({ to: '/i/$id', params: { id } }),
    currentItemId: itemIdOfPath(pathname),
    currentFolderId: folderIdOfPath(pathname),
  };
}
