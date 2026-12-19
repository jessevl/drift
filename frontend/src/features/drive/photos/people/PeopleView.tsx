/**
 * @file PeopleView.tsx
 * @description The People page of Photos (`/drive/photos/people`, design: People): named people as round face crops ordered by photo count, then the Suggested groups with Name and Hide, then "Not yet named": every face that belongs to nobody yet (see UnnamedFaces), with a line on how People learns. The docked bar holds "Review matches" with its count, Select and More (Show hidden people). In Select mode cards toggle, and the floating pill offers "Merge into one person" and Hide. The status line counts people and suggestions; a quiet line says faces never leave the server and how far the analysis is. Without Compass (which finds faces) the people found stay browsable and the quiet line says new photos wait; with nobody found yet the page says People needs Compass.
 * Used by: the route drive.photos_.people.index.tsx.
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { SelectionPill, toastError, toastSuccess } from "@frameer/components";
import { EmptyState } from "@frameer/components/ui/EmptyState";
import { AppLink } from "@frameer/shell/AppLink";
import { stageScroll } from "@frameer/shell/stageScroll";
import { useStageTools, type StageTool } from "@frameer/shell/stageTools";
import { hidePeople, mergePeople, subscribeToPeople, type FacePerson } from "@/api/facesApi";
import { DriftMore, DriftSelect, ScanFace } from "@/items/icons/lucide";
import { FaceCircle } from "@/items/people/FaceCircle";
import { NameDialog } from "@/items/people/NameDialog";
import { nameOrMerge } from "@/items/people/naming";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList } from "@/items/ui/MenuList";
import type { PanelAnchor } from "@/items/ui/anchor";
import { PEOPLE_REVIEW_HREF } from "@/lib/photosZoom";
import { STAGE_SCROLL_PT18 } from "@/lib/stageScroll";
import { useFacesStore } from "@/stores/facesStore";
import { mergeTarget, peopleStatus, privacyLine } from "@/stores/selectors/people";
import { useStageText } from "@/stores/stageStatsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { PersonCard, SuggestedCard } from "./PeopleCards";
import { UnnamedFaces } from "./UnnamedFaces";
import { usePeopleList } from "./usePeopleList";
import { useUnnamedFaces } from "./useUnnamedFaces";

const GRID = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-x-3.5 gap-y-5 p-0";
const KICKER = "m-0 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]";

/** Shown instead of the page while People is off in the workspace. */
function PeopleOff({ canManage }: { canManage: boolean }) {
  return (
    <EmptyState kind="photos" testId="people-off" title="People is off">
      {canManage ? (
        <>
          Turn it on in <AppLink href="/settings/compass">Settings › Compass</AppLink> to find faces in your photos on this server.
        </>
      ) : (
        "The workspace owner can turn it on in Settings › Compass."
      )}
    </EmptyState>
  );
}

export function PeopleView() {
  const router = useRouter();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const settings = useFacesStore((s) => (s.workspace === workspace ? s.settings : null));
  const [showHidden, setShowHidden] = useState(false);
  const { list, failed, reload } = usePeopleList(workspace, showHidden);
  const unnamed = useUnnamedFaces(workspace, !(settings && !settings.enabled));
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [naming, setNaming] = useState<FacePerson | null>(null);
  const [menu, setMenu] = useState<PanelAnchor | null>(null);

  // The learning job (and the grouping) announce themselves: reload what they may have changed, no polling.
  const refreshUnnamed = unnamed.refresh;
  useEffect(() => {
    if (!workspace) return;
    return subscribeToPeople(workspace, () => {
      void reload();
      void refreshUnnamed();
    });
  }, [workspace, reload, refreshUnnamed]);

  const people = useMemo(() => list?.people ?? [], [list]);
  const suggested = useMemo(() => list?.suggested ?? [], [list]);
  const everyone = useMemo(() => [...people, ...suggested, ...(list?.hidden ?? [])], [people, suggested, list]);
  const picked = everyone.filter((p) => selected.has(p.id));

  const tools = useMemo<StageTool[]>(
    () => [
      { id: "review", label: "Review matches", icon: ScanFace, pill: true, count: list?.reviewCount ?? 0, onClick: () => router.history.push(PEOPLE_REVIEW_HREF) },
      {
        id: "select",
        label: "Select",
        icon: DriftSelect,
        pill: true,
        pillIcon: true,
        active: selecting,
        onClick: () => {
          setSelecting((on) => !on);
          setSelected(new Set());
        },
      },
      { id: "more", label: "More", icon: DriftMore, active: menu !== null, onClick: (anchor) => setMenu(anchor) },
    ],
    [list?.reviewCount, selecting, menu, router],
  );
  useStageTools(list ? tools : null);
  useStageText(list ? peopleStatus(people.length, suggested.length) : null);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const clear = () => {
    setSelected(new Set());
    setSelecting(false);
  };

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    } finally {
      await reload();
    }
  };
  const merge = () => {
    const into = mergeTarget(picked);
    if (!workspace || !into || picked.length < 2) return;
    void run(() => mergePeople(workspace, into.id, picked.filter((p) => p.id !== into.id).map((p) => p.id)), "Merged into one person").then(clear);
  };
  const hide = (ids: readonly string[], hidden = true) => {
    if (!workspace || ids.length === 0) return;
    void run(() => hidePeople(workspace, ids, hidden), hidden ? (ids.length === 1 ? "Hidden" : `${ids.length} hidden`) : "Shown again").then(clear);
  };

  if (!workspace) return null;
  if (settings && !settings.enabled) return <PeopleOff canManage={settings.canManage} />;

  return (
    <section aria-labelledby="stage-title" {...stageScroll} data-testid="people-view" className={`h-full overflow-y-auto pb-28 ${STAGE_SCROLL_PT18}`}>
      <h1 id="stage-title" className="sr-only">
        People
      </h1>
      <div className="flex flex-col gap-[26px] px-6 max-md:px-3">
        {failed && !list ? (
          <p role="alert" className="py-16 text-center text-sm text-[var(--ink-2)]">
            Could not load people.{" "}
            <button type="button" onClick={() => void reload()} className="border-0 bg-transparent p-0 font-medium text-[var(--coral-ink)] underline">
              Retry
            </button>
          </p>
        ) : null}
        {!list && !failed ? <p className="py-16 text-center text-sm text-[var(--ink-2)]">Loading…</p> : null}
        {list && people.length === 0 && suggested.length === 0 && unnamed.total === 0 ? (
          settings && !settings.compass ? (
            <EmptyState kind="photos" testId="people-needs-compass" title="People needs Compass">
              Faces are found by Compass, the suite’s AI companion on this server.{" "}
              {settings.canManage ? <AppLink href="/settings/compass">Set up Compass</AppLink> : "The server owner sets it up."}
            </EmptyState>
          ) : (
            <EmptyState kind="photos" testId="people-empty" title="No people yet">
              Faces appear here once photos are analysed. Name one to start.
            </EmptyState>
          )
        ) : null}
        {people.length > 0 ? (
          <section aria-labelledby="people-h" className="flex flex-col gap-3.5">
            <h2 id="people-h" className={KICKER}>
              People
            </h2>
            <ul className={GRID}>
              {people.map((p) => (
                <PersonCard key={p.id} person={p} selecting={selecting} selected={selected.has(p.id)} onToggle={toggle} />
              ))}
            </ul>
          </section>
        ) : null}
        {suggested.length > 0 ? (
          <section aria-labelledby="suggested-h" className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
              <h2 id="suggested-h" className={KICKER}>
                Suggested
              </h2>
              <span className="text-[13px] text-[var(--ink-2)]">Groups of faces Drift thinks are one person. Name one, or select two or more and merge.</span>
            </div>
            <ul className={GRID}>
              {suggested.map((p) => (
                <SuggestedCard key={p.id} person={p} selecting={selecting} selected={selected.has(p.id)} onToggle={toggle} onName={setNaming} onHide={(person) => hide([person.id])} />
              ))}
            </ul>
          </section>
        ) : null}
        {list ? (
          <UnnamedFaces
            workspace={workspace}
            state={unnamed}
            names={people.map((p) => p.name)}
            onAnswered={reload}
            headingClass={KICKER}
          />
        ) : null}
        {list && unnamed.total === 0 && (people.length > 0 || suggested.length > 0) ? <p className="m-0 text-[13px] text-[var(--ink-2)]">Every face has a name or a suggestion.</p> : null}
        {showHidden && list?.hidden ? (
          <section aria-labelledby="hidden-h" className="flex flex-col gap-3.5">
            <h2 id="hidden-h" className={KICKER}>
              Hidden
            </h2>
            {list.hidden.length === 0 ? <p className="text-[13px] text-[var(--ink-2)]">Nobody is hidden.</p> : null}
            <ul className={GRID}>
              {list.hidden.map((p) => (
                <li key={p.id} className="flex flex-col items-center gap-2">
                  <PersonCardStatic person={p} />
                  <button type="button" onClick={() => hide([p.id], false)} className="h-7 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[12.5px] text-[var(--ink)] hover:bg-[var(--hover)]">
                    Show
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {list ? (
          <p className="m-0 max-w-[72ch] text-[12.5px] text-[var(--ink-2)]">
            {settings && !settings.compass && (people.length > 0 || suggested.length > 0 || (unnamed.total ?? 0) > 0)
              ? "New photos are not analysed until Compass, the suite’s AI companion, is back. Everyone found so far stays."
              : privacyLine(list.progress, list.hiddenCount, settings?.nightOnly ?? false)}
          </p>
        ) : null}
      </div>
      <SelectionPill
        count={selected.size}
        onClear={clear}
        label="Selection"
        actions={[
          { id: "merge", label: "Merge into one person", disabled: selected.size < 2, onClick: merge },
          { id: "hide", label: "Hide", onClick: () => hide([...selected]) },
        ]}
      />
      {naming ? (
        <NameDialog
          title="Name this person"
          suggestions={people.map((p) => p.name)}
          onClose={() => setNaming(null)}
          onSubmit={async (name) => {
            await nameOrMerge(workspace, naming.id, name);
            await reload();
          }}
        />
      ) : null}
      {menu ? (
        <FloatingPanel anchor={menu} onClose={() => setMenu(null)} label="More" role="menu">
          <MenuList onDone={() => setMenu(null)} entries={[{ id: "hidden", label: showHidden ? "Hide hidden people" : `Show hidden people${list?.hiddenCount ? ` (${list.hiddenCount})` : ""}`, onSelect: () => setShowHidden((on) => !on) }]} />
        </FloatingPanel>
      ) : null}
    </section>
  );
}

/** A hidden person: face and name, not a link (show them first). */
function PersonCardStatic({ person }: { person: FacePerson }) {
  return (
    <span className="flex flex-col items-center gap-2 opacity-70">
      <FaceCircle src={person.cover} size={72} />
      <span className="max-w-[124px] truncate text-sm font-semibold">{person.name || "Unnamed"}</span>
    </span>
  );
}
