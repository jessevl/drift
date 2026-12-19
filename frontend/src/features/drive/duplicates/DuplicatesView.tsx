/**
 * @file DuplicatesView.tsx
 * @description The duplicate finder, in three tabs: Identical (files with the same bytes), Same photo (re-saved, resized or converted copies of one picture) and Similar (shots of one moment). The suggested copy has a coral ring; "Keep this one" and "Keep suggested" move the others to the trash after moving their favorites and album places to the kept photo, with an Undo; "Not duplicates" hides a pair for good; "Keep all suggested" does the same for the whole tab. The status line says how many groups there are and how much can be freed.
 *
 * Used by: the `/drive/photos/duplicates` and `/drive/duplicates` routes.
 */
import { useState } from 'react';
import type { DuplicateKind } from '@/api/browseApi';
import { useStageText } from '@/stores/stageStatsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { PILL, PRIMARY } from './buttonStyles';
import { statusLine } from './duplicatesModel';
import { GroupCard, SimilarCard } from './GroupCard';
import { useDuplicates } from './useDuplicates';

const TABS: { kind: DuplicateKind; label: string; note: string; empty: string }[] = [
  { kind: 'identical', label: 'Identical', note: 'Files with exactly the same content. Keep one and the other copies go to the trash. They share one stored copy, so this frees no space.', empty: 'No identical files. Every file has its own content.' },
  { kind: 'same', label: 'Same photo', note: 'Copies of one picture in different files: resized, re-saved or converted. The suggested copy has a ring. Keeping it moves the others to the trash; their favorites and album places move to the copy you keep.', empty: 'No photo is saved twice in different files.' },
  { kind: 'similar', label: 'Similar', note: 'Shots taken within a minute of each other that look almost the same. Choose the ones to keep; the rest go to the trash.', empty: 'No similar shots found.' },
];

export function DuplicatesView() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  // The page opens on the first tab that has groups (Identical when it has some); a tab the user picked stays.
  const [picked, setPicked] = useState<DuplicateKind | null>(null);
  const [first, setFirst] = useState<DuplicateKind | null>(null);
  const kind = picked ?? first;
  const state = useDuplicates(workspace, kind);
  const { groups, summary } = state;
  // Decided once, when the counts first arrive: later counts must not move the page to another tab.
  if (first === null && summary) setFirst((TABS.find((t) => summary[t.kind].groups > 0) ?? TABS[0])?.kind ?? 'identical');
  const tab = TABS.find((t) => t.kind === kind) ?? TABS[0];
  const shownKind = kind ?? tab?.kind;
  useStageText(statusLine(summary, shownKind));
  const count = (k: DuplicateKind) => summary?.[k].groups;

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL}`} data-testid="duplicates-view">
      <header className="flex flex-wrap items-center justify-between gap-2.5 px-[18px] pb-3 pt-3.5">
        <h1 id="stage-title" className="text-[21px] font-semibold text-[var(--ink)]">
          Duplicates
        </h1>
        <div role="tablist" aria-label="Kind of duplicate" className="flex gap-0.5 rounded-2xl bg-[var(--paper-3)] p-[3px]">
          {TABS.map((t) => {
            const n = count(t.kind);
            return (
              <button
                key={t.kind}
                type="button"
                role="tab"
                aria-selected={shownKind === t.kind}
                onClick={() => setPicked(t.kind)}
                className={`rounded-xl px-3 py-1 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${shownKind === t.kind ? 'bg-[var(--paper)] text-[var(--ink)] shadow-[var(--shadow-xs)]' : 'text-[var(--ink-2)]'}`}
              >
                {t.label}
                {n !== undefined ? <span className="ml-1.5 font-mono text-[11.5px]">{n}</span> : null}
              </button>
            );
          })}
        </div>
        <button type="button" disabled={state.busy || !groups || groups.length === 0} onClick={() => void state.keepAllSuggested()} className={PRIMARY}>
          Keep all suggested
        </button>
      </header>
      <div className="flex flex-col gap-4 px-[18px] pb-28" role="tabpanel" aria-label={tab?.label}>
        <p className="m-0 max-w-[70ch] text-[13.5px] text-[var(--ink-2)]">{tab?.note}</p>
        {state.failed ? (
          <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Could not look for duplicates. Check your connection.
          </p>
        ) : groups === null ? (
          <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Looking for duplicates…
          </p>
        ) : groups.length === 0 ? (
          <p data-testid="duplicates-empty" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            {tab?.empty}
          </p>
        ) : (
          groups.map((group) =>
            group.kind === 'similar' ? (
              <SimilarCard key={group.key} group={group} onKeep={(g, ids) => void state.keep(g, ids)} onDismiss={(g) => void state.dismiss(g)} />
            ) : (
              <GroupCard key={group.key} group={group} onKeep={(g, ids) => void state.keep(g, ids)} onDismiss={(g) => void state.dismiss(g)} onExpand={state.expand} />
            ),
          )
        )}
        {state.hasMore && groups && groups.length > 0 ? (
          <div className="flex justify-center py-2">
            <button type="button" onClick={state.loadMore} className={PILL}>
              Show more
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
