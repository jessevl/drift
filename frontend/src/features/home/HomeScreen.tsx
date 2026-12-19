/**
 * @file HomeScreen.tsx
 * @description Home (`/`), a Today hub in two bands. The first is the desk's: on the left the greeting with a line of facts (the date, the tasks due today as a link to Today in Tasks, the last edit by someone else), a row of small pills (the Journal's last seven days and streak, and after an update What's new), and the one omnibox that searches and creates; on the right the greeting desk, large. On a narrow stage the desk stands behind the greeting, faded. The second band is "Jump back in" with live previews, across the stage. Home is the drive's workspace root without the root listing (the Drive pane and `/drive` still list it).
 *
 * The suggestions are a server query, loaded when Home opens and when the workspace changes. The task parser comes from the route, so features stay apart.
 * Used by: the `/` route.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { fetchSuggested, type Suggestion } from '@/api/homeApi';
import { AppLink } from '@frameer/shell/AppLink';
import { hrefOf } from '@/items/hrefs';
import { GreetingDesk } from '@/items/pictures/LazyPictures';
import { baseName } from '@/items/registry';
import { getTodayISO } from '@/lib/dateUtils';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';
import { todayCounts } from '@/stores/selectors/tasks';
import { useAuthStore } from '@/stores/authStore';
import { useTaskList } from '@/stores/tasksStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { HomeJournal } from './HomeJournal';
import { HomeOmnibox } from './HomeOmnibox';
import { JumpBackIn } from './JumpBackIn';
import { WhatsNewCard } from '@frameer/components/ui/WhatsNewCard';
import { MomentPicture } from '@/items/pictures/LazyPictures';
import { whatsNew } from './whatsNew';
import { useHomeDesk } from './deskModel';
import { dueTodayLabel, factsLine, firstNameOf, greetingFor, lastEditBySomeoneElse, whenLabel } from './homeText';
import type { ParsedTask } from './omnibox';

const SUGGESTIONS = 10;

function useSuggestions(workspace: string | null): Suggestion[] | null {
  // What was loaded and for which workspace: another workspace's data shows as loading.
  const [suggested, setSuggested] = useState<{ workspace: string; items: Suggestion[] } | null>(null);

  useEffect(() => {
    if (!workspace) return;
    let current = true;
    fetchSuggested(workspace, getTodayISO(), SUGGESTIONS)
      .then((items) => current && setSuggested({ workspace, items: items.slice(0, SUGGESTIONS) }))
      .catch(() => current && setSuggested({ workspace, items: [] }));
    return () => {
      current = false;
    };
  }, [workspace]);

  return suggested?.workspace === workspace ? suggested.items : null;
}

/** The tasks due today and the overdue ones in live lists (`todayCounts`, the same numbers as Today's header and the sidebar), for the greeting's facts. */
function useDueTodayCount(): { left: number; overdue: number } {
  const tasks = useTaskList();
  const snapshot = useItemsStore(selectSnapshot);
  const today = getTodayISO();
  return useMemo(() => {
    const live = new Set(tasksLists(snapshot).flatMap((group) => group.lists.map((list) => list.id)));
    const { left, overdue } = todayCounts(tasks.filter((task) => live.has(task.list)), today);
    return { left, overdue };
  }, [tasks, snapshot, today]);
}

interface HomeScreenProps {
  /** The tasks feature's quick-add parser, for "task Call plumber fri #renovation !high". */
  parseTask: (text: string, lists: ReadonlyArray<{ id: string; name: string }>) => ParsedTask;
}

export function HomeScreen({ parseTask }: HomeScreenProps) {
  const user = useAuthStore((s) => s.user);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const suggestions = useSuggestions(workspace);
  const { left: dueToday, overdue } = useDueTodayCount();

  const now = dayjs();
  const name = firstNameOf(user);
  const edit = lastEditBySomeoneElse(suggestions ?? []);
  const due = dueTodayLabel(dueToday, overdue);
  const [news, setNews] = useState(whatsNew.hasUnseen);
  const desk = useHomeDesk(suggestions, news);
  // The omnibox's last key, read by the desk's laptop on its own frames: typing does not render Home again.
  const typedAt = useRef(0);
  const link = 'rounded text-[var(--coral-ink)] underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`@container h-full overflow-y-auto ${STAGE_SCROLL}`} data-testid="home">
      <div className="flex flex-col gap-8 px-3.5 pb-24 pt-3.5 @min-[560px]:px-7 @min-[560px]:pt-[26px]">
        {/* The desk's band: the words and the omnibox on the left, the desk filling the right. */}
        <div className="flex flex-col gap-4 @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:gap-8">
          <div className="flex min-w-0 flex-1 flex-col gap-[22px]">
            <div className="flex flex-col">
              {/* On a narrow stage the desk stands large in the middle, fading into the screen toward its foot, and the greeting sits on the fade. */}
              <div className="relative -mx-3.5 @min-[560px]:hidden">
                <GreetingDesk model={desk} typedAt={typedAt} className="mx-auto aspect-[5/4] w-full max-w-[440px]" />
                <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,transparent_45%,var(--paper)_94%)]" />
              </div>
              <div className="relative -mt-[70px] flex flex-col gap-1 @min-[560px]:mt-0">
                <h1 id="stage-title" className="relative text-[30px] font-bold leading-9 tracking-[-0.025em] text-[var(--ink)] @min-[900px]:text-[36px] @min-[900px]:leading-[42px]">
                  {greetingFor(now.hour())}
                  {name ? (
                    <>
                      , <span className="text-[var(--coral)]">{name}</span>
                    </>
                  ) : null}
                </h1>
                <p data-testid="home-facts" className="relative text-sm text-[var(--ink-2)]">
                  {factsLine(now)}
                {due ? (
                  <>
                    {' · '}
                    <AppLink href="/tasks" className={link}>
                      {due}
                    </AppLink>
                  </>
                ) : null}
                  {edit ? (
                    <>
                      {' · '}
                      {edit.actorName} edited{' '}
                      <AppLink href={hrefOf(edit.item)} className={link}>
                        {baseName(edit.item)}
                      </AppLink>{' '}
                      {whenLabel(edit.at)}
                    </>
                  ) : null}
                </p>
              </div>
              {/* The journal and the news, as pills: small things that need no card of their own. */}
              <div className="mt-2.5 flex flex-wrap gap-2">
                <HomeJournal />
                <WhatsNewCard source={whatsNew} appName="Drift" picture={<MomentPicture moment="parcel" className="h-7 w-8 flex-none" />} testId="home-whats-new" onSeen={() => setNews(false)} />
              </div>
            </div>
            <HomeOmnibox
              parseTask={parseTask}
              onType={() => {
                typedAt.current = performance.now();
              }}
            />
          </div>
          {/* The greeting desk, lit for the hour: Home's picture, as wide as the band allows. */}
          <GreetingDesk model={desk} typedAt={typedAt} className="hidden aspect-[5/4] flex-none @min-[560px]:block @min-[560px]:w-[min(48%,560px)]" />
        </div>
        <JumpBackIn suggestions={suggestions} />
      </div>
    </section>
  );
}
