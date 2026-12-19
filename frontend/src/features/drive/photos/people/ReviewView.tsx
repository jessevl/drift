/**
 * @file ReviewView.tsx
 * @description Review matches (`/drive/photos/people/review`): one uncertain match at a time, keyboard first. The photo with the face outlined and the rest dimmed, "Is this Ana?" with the person's face and five of their confirmed faces, Yes (Y), No (N) and Skip (S), "It's someone else…" (a name), and the next questions below. A progress bar and "3 of 14" count the session; the queue reloads when the loaded part runs out.
 * Used by: the route drive.photos_.people.review.tsx.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toastError } from "@frameer/components";
import { EmptyState } from "@frameer/components/ui/EmptyState";
import { AppLink } from "@frameer/shell/AppLink";
import { stageScroll } from "@frameer/shell/stageScroll";
import { answerFace, fetchReview, type FaceAnswer, type ReviewEntry } from "@/api/facesApi";
import { FaceCircle } from "@/items/people/FaceCircle";
import { FacePhoto } from "@/items/people/FacePhoto";
import { NameDialog } from "@/items/people/NameDialog";
import { PEOPLE_HREF } from "@/lib/photosZoom";
import { STAGE_SCROLL_PT18 } from "@/lib/stageScroll";
import { useFacesStore } from "@/stores/facesStore";
import { reviewKeyAction, type ReviewAction } from "@/stores/selectors/people";
import { useStageText } from "@/stores/stageStatsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { localTaken } from "../photoFacts";
import { reviewQuestion } from "./peopleModel";

const KBD = "rounded-[6px] px-1.5 font-mono text-[11.5px]";

function caption(entry: ReviewEntry): string {
  const taken = entry.item.takenLocal ? localTaken({ takenAt: entry.item.takenLocal, takenLocal: entry.item.takenLocal }) : "";
  const day = /^\d{4}-\d{2}-\d{2}/.test(taken) ? new Date(`${taken.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
  return [entry.item.name, day].filter(Boolean).join(" · ");
}

export function ReviewView() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [queue, setQueue] = useState<ReviewEntry[] | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [busy, setBusy] = useState(false);
  const [someoneElse, setSomeoneElse] = useState(false);

  const load = useCallback(
    (): Promise<void> =>
      workspace
        ? fetchReview(workspace, 20).then(
            (next) => {
              setQueue(next.items);
              setRemaining(next.total);
            },
            (error: unknown) => {
              setQueue([]);
              toastError(error instanceof Error ? error.message : "Could not load the matches");
            },
          )
        : Promise.resolve(),
    [workspace],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const current = queue?.[0];
  const total = answered + remaining;

  const answer = useCallback(
    async (body: FaceAnswer) => {
      if (!workspace || !current || busy) return;
      setBusy(true);
      try {
        await answerFace(workspace, current.face.id, body);
        setAnswered((n) => n + 1);
        setRemaining((n) => Math.max(0, n - 1));
        const rest = (queue ?? []).slice(1);
        setQueue(rest);
        if (rest.length === 0) await load();
      } catch (error) {
        toastError(error instanceof Error ? error.message : "That did not work");
      } finally {
        setBusy(false);
      }
    },
    [workspace, current, busy, queue, load],
  );

  const act = useCallback(
    (action: ReviewAction) => {
      if (!current) return;
      if (action === "yes") void answer({ person: current.person.id });
      else if (action === "no") void answer({ reject: current.person.id });
      else void answer({ skip: true });
    },
    [current, answer],
  );

  // The keys read the latest face through a ref set in a layout effect, which runs in the same commit as the DOM: a listener
  // re-added in a passive effect lags the face on screen, so a key pressed in that gap went to the previous face (or none).
  const keys = useRef({ act, someoneElse });
  useLayoutEffect(() => {
    keys.current = { act, someoneElse };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (keys.current.someoneElse || (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)))) return;
      const action = reviewKeyAction(event);
      if (!action) return;
      event.preventDefault();
      keys.current.act(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (workspace && queue !== null && queue.length === 0) void useFacesStore.getState().refresh(workspace);
  }, [workspace, queue]);

  useStageText(queue === null ? null : current ? `${answered + 1} of ${total}` : "Nothing to review");

  if (!workspace) return null;
  const percent = total > 0 ? Math.round((answered / total) * 100) : 0;
  const name = current?.person.name ?? "";

  return (
    <section aria-labelledby="review-title" {...stageScroll} data-testid="review-view" className={`h-full overflow-y-auto pb-28 ${STAGE_SCROLL_PT18}`}>
      <h1 id="review-title" className="sr-only">
        Review matches
      </h1>
      {queue === null ? <p className="py-16 text-center text-sm text-[var(--ink-2)]">Loading…</p> : null}
      {queue !== null && !current ? (
        <EmptyState kind="clear" testId="review-empty" title="All caught up">
          No uncertain matches right now. <AppLink href={PEOPLE_HREF}>Back to People</AppLink>
        </EmptyState>
      ) : null}
      {current ? (
        <div className="mx-auto flex w-full max-w-[760px] flex-col items-center gap-[26px] px-6 max-md:px-3">
          <div role="progressbar" aria-label="Review progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={answered} className="h-1 w-full rounded-full bg-[var(--paper-3)]">
            <span className="block h-full rounded-full bg-[var(--coral)]" style={{ width: `${percent}%` }} />
          </div>
          <p className="m-0 self-end text-[13px] tabular-nums text-[var(--ink-2)]" data-testid="review-position">
            {answered + 1} of {total}
          </p>
          <div className="flex w-full flex-wrap items-stretch gap-6">
            <figure className="m-0 flex min-w-[260px] flex-[1_1_340px] flex-col gap-2.5">
              <FacePhoto
                item={{ type: "file", thumbs: current.item.thumbs ?? null, thumbHash: current.item.thumbHash ?? "", meta: current.item.meta }}
                boxes={[{ id: current.face.id, box: current.face.box }]}
                focus={current.face.id}
                dim
                fallback={<img src={current.face.thumb} alt="" className="absolute inset-0 h-full w-full object-contain" />}
              />
              <figcaption className="text-[12.5px] text-[var(--ink-2)]">{caption(current)}</figcaption>
            </figure>
            <div className="flex min-w-[260px] flex-[1_1_300px] flex-col justify-center gap-[18px]">
              <div className="flex items-center gap-3.5">
                <FaceCircle src={current.person.cover} size={96} />
                <div className="flex flex-col gap-1">
                  <h2 className="m-0 text-[26px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{reviewQuestion(current.person)}</h2>
                  <span className="text-[13px] text-[var(--ink-2)]">Close to {name ? `${name}’s` : "these"} faces, but not close enough to add on its own.</span>
                </div>
              </div>
              {current.refs.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">{name ? `${name} in other photos` : "In other photos"}</span>
                  <div className="flex gap-2">
                    {current.refs.slice(0, 5).map((src) => (
                      <FaceCircle key={src} src={src} size={52} />
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => act("yes")} className="flex h-10 items-center gap-2 rounded-full border-0 bg-[var(--coral-strong)] px-[18px] text-sm font-medium text-white hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60">
                  {name ? `Yes, ${name}` : "Yes"} <kbd className={`${KBD} bg-white/20`}>Y</kbd>
                </button>
                <button type="button" disabled={busy} onClick={() => act("no")} className="flex h-10 items-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-[18px] text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60">
                  No <kbd className={`${KBD} bg-[var(--paper-3)]`}>N</kbd>
                </button>
                <button type="button" disabled={busy} onClick={() => act("skip")} className="flex h-10 items-center gap-2 rounded-full border-0 bg-transparent px-3 text-sm text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60">
                  Skip <kbd className={`${KBD} bg-[var(--paper-3)]`}>S</kbd>
                </button>
              </div>
              <button type="button" onClick={() => setSomeoneElse(true)} className="self-start border-0 bg-transparent p-0 text-[13.5px] text-[var(--coral-ink)] underline-offset-2 hover:underline">
                It’s someone else…
              </button>
            </div>
          </div>
          {queue && queue.length > 1 ? (
            <section aria-label="Up next" className="flex w-full flex-col gap-2.5 border-t border-[var(--line)] pt-[18px]">
              <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">Up next</span>
              <ul className="m-0 flex list-none flex-wrap gap-3.5 p-0">
                {queue.slice(1, 6).map((entry) => (
                  <li key={entry.face.id} className="flex flex-col items-center gap-1 text-[12px] text-[var(--ink-2)]">
                    <FaceCircle src={entry.face.thumb} size={56} />
                    {entry.person.name ? `${entry.person.name}?` : "Same person?"}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <p role="status" className="m-0 w-full border-t border-[var(--line)] pt-2.5 text-[12.5px] text-[var(--ink-2)]">
            Your answers are kept: a face you confirm never moves to someone else.
          </p>
        </div>
      ) : null}
      {someoneElse && current ? <NameDialog title="Who is this?" onClose={() => setSomeoneElse(false)} onSubmit={(who) => answer({ name: who })} /> : null}
    </section>
  );
}
