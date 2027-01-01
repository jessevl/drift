/**
 * @file PersonPage.tsx
 * @description One person (`/drive/photos/people/$id`): their face, name and photo count, "Often with" (the people they share the most photos with), and their photos by month. The docked bar has Rename (Name for a suggested group) and More with Change cover, Hide or Show, and Remove. Change cover asks for a photo and uses this person's face in it; Remove asks first, then the faces become unassigned.
 * Used by: the route drive.photos_.people.$id.tsx.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toastError, toastSuccess } from "@frameer/components";
import { AppLink } from "@frameer/shell/AppLink";
import { stageScroll } from "@frameer/shell/stageScroll";
import { useStageTools, type StageTool } from "@frameer/shell/stageTools";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { fetchFaces, fetchPerson, removePerson, updatePerson, type PersonDetail } from "@/api/facesApi";
import { DriftMore, Pencil } from "@/items/icons/lucide";
import { FaceCircle } from "@/items/people/FaceCircle";
import { NameDialog } from "@/items/people/NameDialog";
import { nameOrMerge } from "@/items/people/naming";
import type { Item } from "@/items/types";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList } from "@/items/ui/MenuList";
import type { PanelAnchor } from "@/items/ui/anchor";
import { PEOPLE_HREF, personHref } from "@/lib/photosZoom";
import { STAGE_SCROLL_PT18 } from "@/lib/stageScroll";
import { useFacesStore } from "@/stores/facesStore";
import { photoCount } from "@/stores/selectors/people";
import { useStageText } from "@/stores/stageStatsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { personTitle } from "./peopleModel";
import { PersonPhotos } from "./PersonPhotos";

export function PersonPage({ id }: { id: string }) {
  const router = useRouter();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const scrollRef = useRef<HTMLElement>(null);
  const [detail, setDetail] = useState<PersonDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [naming, setNaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<PanelAnchor | null>(null);

  const load = useCallback(
    (): Promise<void> =>
      workspace
        ? fetchPerson(workspace, id).then(
            (next) => {
              setDetail(next);
              setMissing(false);
            },
            () => setMissing(true),
          )
        : Promise.resolve(),
    [workspace, id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const person = detail?.person;
  const tools = useMemo<StageTool[]>(
    () => [
      { id: "rename", label: person?.name ? "Rename" : "Name", icon: Pencil, pill: true, pillIcon: true, onClick: () => setNaming(true) },
      { id: "more", label: "More", icon: DriftMore, active: menu !== null, onClick: (anchor) => setMenu(anchor) },
    ],
    [person?.name, menu],
  );
  useStageTools(person ? tools : null);
  useStageText(person ? photoCount(person.faceCount) : null);

  if (!workspace) return null;
  const changed = async () => {
    await load();
    void useFacesStore.getState().refresh(workspace);
  };
  const toggleHidden = async () => {
    if (!person) return;
    try {
      await updatePerson(workspace, person.id, { hidden: !person.hidden });
      toastSuccess(person.hidden ? "Shown again" : "Hidden from People");
      await changed();
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    }
  };
  const remove = () => {
    if (!person) return;
    useConfirmStore.getState().requestConfirm({
      title: `Remove ${personTitle(person)}?`,
      message: "The person is removed. Their photos stay; the faces in them become unnamed and are not suggested as this person again.",
      confirmLabel: "Remove",
      variant: "danger",
      onConfirm: () => {
        void removePerson(workspace, person.id).then(
          () => {
            toastSuccess("Removed");
            void useFacesStore.getState().refresh(workspace);
            router.history.push(PEOPLE_HREF);
          },
          (error: unknown) => toastError(error instanceof Error ? error.message : "That did not work"),
        );
      },
    });
  };
  const pickCover = async (item: Item) => {
    if (!person) return;
    try {
      const face = (await fetchFaces(workspace, item.id)).find((f) => f.person === person.id);
      if (!face) throw new Error("This photo has no face of this person to use.");
      await updatePerson(workspace, person.id, { coverFace: face.id });
      setPicking(false);
      toastSuccess("Cover changed");
      await changed();
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    }
  };

  return (
    <section ref={scrollRef} aria-labelledby="person-title" {...stageScroll} data-testid="person-page" className={`h-full overflow-y-auto pb-28 ${STAGE_SCROLL_PT18}`}>
      <div className="flex flex-col gap-6 px-6 max-md:px-3">
        {missing && !person ? <p className="py-16 text-center text-sm text-[var(--ink-2)]">This person is not here any more.</p> : null}
        {person ? (
          <>
            <header className="flex items-center gap-4">
              <FaceCircle src={person.cover} size={96} />
              <div className="flex min-w-0 flex-col gap-1">
                <h1 id="person-title" className="m-0 truncate text-[26px] font-semibold tracking-[-0.01em] text-[var(--ink)]">
                  {personTitle(person)}
                </h1>
                <span className="text-[13px] tabular-nums text-[var(--ink-2)]">
                  {photoCount(person.faceCount)}
                  {person.hidden ? " · hidden from People" : ""}
                </span>
              </div>
            </header>
            {detail.oftenWith.length > 0 ? (
              <section aria-labelledby="often-h" className="flex flex-col gap-2">
                <h2 id="often-h" className="m-0 text-xs font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                  Often with
                </h2>
                <ul className="m-0 flex list-none flex-wrap gap-3.5 p-0">
                  {detail.oftenWith.map((other) => (
                    <li key={other.id}>
                      <AppLink href={personHref(other.id)} className="flex flex-col items-center gap-1 rounded-[var(--radius-list)] p-1 text-[12px] text-[var(--ink-2)] no-underline outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                        <FaceCircle src={other.cover} size={56} />
                        <span className="max-w-[80px] truncate">{other.name}</span>
                      </AppLink>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {picking ? (
              <p role="status" className="m-0 flex items-center gap-3 rounded-[var(--radius-list)] bg-[var(--paper-2)] px-3.5 py-2.5 text-[13px] text-[var(--ink)]">
                Choose a photo: its face of {personTitle(person)} becomes the cover.
                <button type="button" onClick={() => setPicking(false)} className="ml-auto h-7 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[12.5px] hover:bg-[var(--hover)]">
                  Cancel
                </button>
              </p>
            ) : null}
            <PersonPhotos key={person.id} workspace={workspace} person={person.id} scrollRef={scrollRef} {...(picking ? { onPick: (item: Item) => void pickCover(item) } : {})} />
          </>
        ) : null}
      </div>
      {naming && person ? (
        <NameDialog
          title={person.name ? "Rename" : "Name this person"}
          initial={person.name}
          onClose={() => setNaming(false)}
          onSubmit={async (name) => {
            const holder = await nameOrMerge(workspace, person.id, name);
            if (holder !== person.id) router.history.push(personHref(holder));
            else await changed();
          }}
        />
      ) : null}
      {menu && person ? (
        <FloatingPanel anchor={menu} onClose={() => setMenu(null)} label="More" role="menu">
          <MenuList
            onDone={() => setMenu(null)}
            entries={[
              { id: "cover", label: "Change cover", onSelect: () => setPicking(true) },
              { id: "hide", label: person.hidden ? "Show in People" : "Hide from People", onSelect: () => void toggleHidden() },
              { id: "remove", label: "Remove", danger: true, divider: true, onSelect: remove },
            ]}
          />
        </FloatingPanel>
      ) : null}
    </section>
  );
}
