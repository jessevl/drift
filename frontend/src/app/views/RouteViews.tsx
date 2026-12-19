/**
 * @file RouteViews.tsx
 * @description The body of every route: Home (the drive's root with a greeting), the drive (the item UI kit's listing), Recent, Starred and the trash; Pages and Tasks; a placeholder for Whiteboards; and `/i/$id`, which shows a file in Quick Look over its folder and any other item through the type registry's view.
 * Based on planneer@a73f6b2:frontend/src/routes/index.tsx, pages.tsx, tasks.tsx (the route shells)
 *
 * Used by: the route files in src/routes.
 */
import { ItemName } from '@/items/ui/ItemName';
import { ActivityViewLazy } from '@/features/drive/activity/activityChunk';
import { lazy, Suspense, useEffect } from 'react';
import { getRouteApi, Navigate, useRouter } from '@tanstack/react-router';
import { DriveStage } from '@/features/drive/DriveStage';
import { TasksLanding } from '@/features/tasks/TasksLanding';
import { HomeScreen } from '@/features/home/HomeScreen';
import { HomeTaskField } from '@/features/tasks/quickAdd/HomeTaskField';
import { parseQuickAdd } from '@/features/tasks/quickAdd/parseQuickAdd';
import { TaskFieldContext, type RenderTaskField } from '@/lib/taskField';
import { ItemListView } from '@/features/drive/ItemListView';
import { SmartBuiltinView } from '@/features/smart/SmartBuiltinView';
import { DuplicatesView } from '@/features/drive/duplicates/DuplicatesView';
import { PhotosView } from '@/features/drive/photos/PhotosView';
import { SharedView } from '@/features/drive/SharedView';
import { TrashView } from '@/features/drive/TrashView';
import { PagesLanding } from '@/features/pages/PagesLanding';
import { BasesLanding } from '@/features/bases/BasesLanding';
import { WhiteboardsLanding } from '@/features/whiteboards/WhiteboardsLanding';
import { TodaysJournal } from '@/features/pages/TodaysJournal';
import { STALL_MS, useElapsed } from '@/lib/useElapsed';
import { preloadVersionsPage } from '@/app/shell/panels/versionsPageChunk';
import { openedKindOf, rememberOpened } from '@/items/openedKinds';
import { baseName, dedicatedViewOf, getTypeDef, hasBlob, preloadItemViews } from '@/items/registry';
import { OpeningPicture } from '@/items/pictures/LazyPictures';
import { opensInOfficeEditor } from '@/items/office/officeSupport';
import { useItemById } from '@/items/useItemById';
import { useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';
import { hrefOf } from '@/items/hrefs';
import { useItemStateStore } from '@/stores/itemStateStore';
import { isTaskFilter } from '@/app/shell/views';
import { FileQuickLookRoute } from './FileQuickLookRoute';
import { StagePlaceholder } from './StagePlaceholder';

// The activity feed and the smart folders overview load when opened.
const SmartOverview = lazy(() => import('@/features/smart/SmartOverview').then((m) => ({ default: m.SmartOverview })));
// The document editor (BetterOffice, in the browser) loads only when a Word, Excel or PowerPoint file is opened; its engines are chunks of their own, per format.
const BuiltinOfficeEditor = lazy(() => import('@/items/office/builtin/BuiltinOfficeEditor').then((m) => ({ default: m.BuiltinOfficeEditor })));

const renderTaskField: RenderTaskField = (props) => <HomeTaskField {...props} />;

/** Home is a Today hub: the greeting, the omnibox, "Jump back in" and the Today and Journal cards. It reads task lines with the tasks feature's quick-add parser and, once a line reads as a task, shows the quick-add field itself. */
export function HomeView() {
  // "Open today's page" and the Jump back in cards open a page: its view and the editor load while the browser is idle, not at the tap.
  useWarmViews();
  return (
    <TaskFieldContext.Provider value={renderTaskField}>
      <HomeScreen parseTask={parseQuickAdd} />
    </TaskFieldContext.Provider>
  );
}

/** Tells the server the user opened an item, for Recent and "Jump back in" (at most once a minute per item). */
function useRecordOpened(id: string | undefined): void {
  useEffect(() => {
    if (id) useItemStateStore.getState().recordOpened(id);
  }, [id]);
}

export function DriveView({ folderId }: { folderId?: string }) {
  useRecordOpened(folderId);
  return <DriveStage folderId={folderId} />;
}

export function DriveSectionView({ section }: { section: 'recent' | 'starred' | 'trash' | 'photos' | 'duplicates' | 'activity' | 'shared' | 'smart' }) {
  if (section === 'trash') return <TrashView />;
  if (section === 'photos') return <PhotosView />;
  if (section === 'duplicates') return <DuplicatesView />;
  if (section === 'shared') return <SharedView />;
  if (section === 'smart') {
    return (
      <Suspense fallback={null}>
        <SmartOverview />
      </Suspense>
    );
  }
  if (section === 'activity') {
    return (
      // Until the page's chunk is in (a cold start before the idle warm-up), its heading answers at once, where the page will have it.
      <Suspense
        fallback={
          <section aria-labelledby="stage-title" className="h-full px-[18px] pt-3.5">
            <h1 id="stage-title" className="text-[22px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--ink)] md:text-[28px]">
              Activity
            </h1>
          </section>
        }
      >
        <ActivityViewLazy />
      </Suspense>
    );
  }
  return <ItemListView list={section} />;
}

/** Loads the list and page views once the browser is idle, so the first list or page opens at once (see `lazyView`). */
/** The item views, and the Versions page of the Info panel (a page's "Versions" opens it). */
function warmViews(): void {
  preloadItemViews();
  preloadVersionsPage();
}

function useWarmViews(): void {
  useEffect(() => {
    const idle = window.requestIdleCallback;
    if (idle) {
      const id = idle(warmViews, { timeout: 1200 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warmViews, 800);
    return () => window.clearTimeout(id);
  }, []);
}

export function PagesView() {
  useWarmViews();
  return <PagesLanding />;
}

/** `/pages/today`: today's journal page. */
export function JournalView() {
  useWarmViews();
  return <TodaysJournal />;
}

/** `/tasks` is Today; `/tasks/$filter` one of the four landing views. */
export function TasksView({ filter, day, view }: { filter?: string; day?: string | undefined; view?: string | undefined }) {
  useWarmViews();
  if (filter !== undefined && !isTaskFilter(filter)) return <StagePlaceholder title="Not found">There is no task view called “{filter}”.</StagePlaceholder>;
  return <TasksLanding filter={filter ?? 'today'} day={day} viewId={view} />;
}

/** `/bases`: the Bases landing. */
export function BasesView() {
  return <BasesLanding />;
}

export function WhiteboardsView() {
  return <WhiteboardsLanding />;
}

/** `/i/$id`: the document editor for a Word, Excel or PowerPoint file, Quick Look for another file, the Drive listing for a folder, the item's own view when its type has one, otherwise a placeholder that names the item. */
export function ItemView({ id }: { id: string }) {
  const router = useRouter();
  const item = useItemById(id);
  const loading = useItemsStore((s) => s.isLoading);
  // A task's own id (a link to a task): it is no item, so it opens its list with the task's sheet over it (`?task=` keeps it through a reload).
  const task = useTasksStore((s) => s.tasksById[id]);
  useRecordOpened(item ? id : undefined);
  // A file is listed, not synced: useItemById asks for its record at once, even while the workspace is still loading.
  const stalled = useElapsed(STALL_MS, item === undefined && loading);

  // Opened lately on this device: its own skeleton shows at once, before the workspace has loaded, in the layout the view will have.
  const lately = !item ? openedKindOf(id) : undefined;
  const Skeleton = lately ? getTypeDef(lately.type).Skeleton : undefined;
  useEffect(() => {
    if (item) rememberOpened({ id: item.id, type: item.type, name: baseName(item) });
  }, [item]);

  if (!item && task) return <Navigate to={hrefOf({ id: task.list, type: 'tasks' })} search={{ task: id } as never} replace />;
  if (!item) {
    return loading && !stalled ? (
      Skeleton ? (
        <Skeleton name={lately?.name} />
      ) : (
        <StagePlaceholder title="Loading…">Opening the item.</StagePlaceholder>
      )
    ) : (
      <StagePlaceholder title="Item not available">
        It may have been deleted, or it is not on this device yet.
        <button type="button" onClick={() => router.history.push('/drive')} className="mx-auto mt-3 flex h-9 items-center rounded-full border border-[var(--line-2)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          Close
        </button>
      </StagePlaceholder>
    );
  }

  // Word, Excel and PowerPoint files open in the document editor, in the stage like a page.
  if (opensInOfficeEditor(item)) {
    return (
      <Suspense fallback={<StagePlaceholder title={<ItemName name={item.name} type={item.type} />}>Opening…</StagePlaceholder>}>
        <BuiltinOfficeEditor key={item.id} item={item} />
      </Suspense>
    );
  }
  // Other files have no page of their own: Quick Look is their viewer, over the folder they are in.
  if (hasBlob(item.type)) return <FileQuickLookRoute item={item} />;
  // A folder's view is the Drive listing; an item link to one opens it there.
  if (item.type === 'folder') return <Navigate to="/drive/f/$folderId" params={{ folderId: item.id }} replace />;
  const { View, Skeleton: Skel } = getTypeDef(item.type);
  if (View) {
    return (
      <Suspense fallback={Skel ? <Skel name={baseName(item)} /> : <StagePlaceholder title={<ItemName name={item.name} type={item.type} />} picture={<OpeningPicture scene={dedicatedViewOf(item.type)} className="h-24 w-32" />}>Opening…</StagePlaceholder>}>
        <View itemId={item.id} />
      </Suspense>
    );
  }
  return <StagePlaceholder title={<ItemName name={item.name} type={item.type} />}>This version of Drift cannot open this kind of item.</StagePlaceholder>;
}

const folderRoute = getRouteApi('/drive/f/$folderId');
const linkedRoute = getRouteApi('/drive/linked/$name');

// A linked folder's view (and the viewers it opens) load when one is opened.
const LinkedFolderView = lazy(() => import('@/features/linked/LinkedFolderView').then((m) => ({ default: m.LinkedFolderView })));
const filterRoute = getRouteApi('/tasks/$filter');
const itemRoute = getRouteApi('/i/$id');
const smartRoute = getRouteApi('/smart/$slug');

/** `/drive/f/$folderId` */
export function DriveFolderRoute() {
  return <DriveView folderId={folderRoute.useParams().folderId} />;
}

/** `/drive/linked/$name?path=`: a folder of the server's disk, read-only. */
export function LinkedFolderRoute() {
  const { name } = linkedRoute.useParams();
  const { path } = linkedRoute.useSearch();
  return (
    <Suspense fallback={null}>
      <LinkedFolderView key={name} name={name} path={path} />
    </Suspense>
  );
}

/** `/tasks/$filter` */
export function TasksFilterRoute() {
  return <TasksView filter={filterRoute.useParams().filter} day={filterRoute.useSearch().day} view={filterRoute.useSearch().view} />;
}

/** `/smart/$slug`: a built-in smart folder. */
export function SmartBuiltinRoute() {
  return <SmartBuiltinView slug={smartRoute.useParams().slug} />;
}

/** `/i/$id` */
export function ItemRoute() {
  return <ItemView id={itemRoute.useParams().id} />;
}
