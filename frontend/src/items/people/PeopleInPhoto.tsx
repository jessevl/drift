/**
 * @file PeopleInPhoto.tsx
 * @description Info › People: the people found in the photo. In the side panel they sit under a small copy of the photo whose face boxes appear while a name is hovered or focused; in Quick Look (`onPhoto`) the photo is on screen already, so there is no copy: the boxes are drawn on Quick Look's photo itself (through the face overlay store) and "Tag someone" draws there, with Esc to stop. A named face links to the person; an uncertain one asks "Ana?" with Yes and No; an unnamed one offers "Who is this?". "Tag someone" lets the user drag a box over a face detection missed and name it; a hand-drawn tag can be removed. Shown only for photos while People is on in the workspace.
 * Used by: InfoCard (the side panel and Quick Look's info), as its People section: a kicker like the panel's other sections.
 */
import { useCallback, useEffect, useId, useState, type FocusEvent } from "react";
import { toastError } from "@frameer/components";
import { AppLink } from "@frameer/shell/AppLink";
import { answerFace, deleteFace, fetchFaces, tagFace, type Face, type FaceAnswer, type FaceBox } from "@/api/facesApi";
import { X } from "@/items/icons/lucide";
import type { Item } from "@/items/types";
import { personHref } from "@/lib/photosZoom";
import { useFaceOverlayStore } from "@/stores/faceOverlayStore";
import { selectPeopleOn, useFacesStore } from "@/stores/facesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { FaceCircle } from "./FaceCircle";
import { FacePhoto } from "./FacePhoto";
import { NameDialog } from "./NameDialog";

const SMALL = "h-6 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-[12px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

/** Whom a face is asked about: a face already in the list, or a box just drawn. */
type Naming = { face: Face } | { box: FaceBox };

interface PeopleInPhotoProps {
  item: Item;
  onNavigate?: () => void;
  /** Quick Look: the boxes go on the photo on screen instead of a small copy here. */
  onPhoto?: boolean;
}

export function PeopleInPhoto({ item, onNavigate, onPhoto = false }: PeopleInPhotoProps) {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  // The side panel and Quick Look can both show it at once.
  const headingId = useId();
  const on = useFacesStore((s) => selectPeopleOn(s, workspace));
  // Both belong to one photo: stepping to the next one in Quick Look starts without faces and without a drawing.
  const [loaded, setLoaded] = useState<{ item: string; faces: Face[] } | null>(null);
  const [drawingFor, setDrawingFor] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const faces = loaded?.item === item.id ? loaded.faces : null;
  const drawing = drawingFor === item.id;
  const setDrawing = (next: boolean | ((on: boolean) => boolean)) => setDrawingFor((typeof next === "function" ? next(drawing) : next) ? item.id : null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const photo = item.type === "file" && item.mime.startsWith("image/");

  useEffect(() => {
    if (workspace) useFacesStore.getState().ensure(workspace);
  }, [workspace]);

  const load = useCallback((): Promise<void> => {
    if (!workspace || !on || !photo) return Promise.resolve();
    const id = item.id;
    return fetchFaces(workspace, id).then(
      (next) => setLoaded({ item: id, faces: next }),
      () => setLoaded({ item: id, faces: [] }),
    );
  }, [workspace, on, photo, item.id]);
  useEffect(() => {
    void load();
  }, [load]);

  // Quick Look's photo draws the boxes: the faces, the one hovered, and the drawing (not while its name is asked).
  const stopDrawing = useCallback(() => setDrawingFor(null), []);
  const shown = onPhoto && workspace !== null && on && photo;
  const drawOnPhoto = drawing && naming === null;
  useEffect(() => {
    if (!shown) return undefined;
    useFaceOverlayStore.getState().show({ item: item.id, boxes: (faces ?? []).map((f) => ({ id: f.id, box: f.box })), focus: hover, drawing: drawOnPhoto, onDraw: (box) => setNaming({ box }), onCancel: stopDrawing });
    return undefined;
  }, [shown, item.id, faces, hover, drawOnPhoto, stopDrawing]);
  useEffect(() => (shown ? () => useFaceOverlayStore.getState().clear(item.id) : undefined), [shown, item.id]);

  if (!workspace || !on || !photo) return null;

  const answer = async (face: Face, body: FaceAnswer) => {
    try {
      await answerFace(workspace, face.id, body);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    }
    await load();
  };
  const remove = async (face: Face) => {
    try {
      await deleteFace(workspace, face.id);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "That did not work");
    }
    await load();
  };
  const saveName = async (name: string) => {
    if (!naming) return;
    if ("face" in naming) await answerFace(workspace, naming.face.id, { name });
    else await tagFace(workspace, { item: item.id, box: naming.box, name });
    await load();
    void useFacesStore.getState().refresh(workspace);
  };

  const list = faces ?? [];
  return (
    <section aria-labelledby={headingId} data-testid="quicklook-people" className="flex flex-col gap-2" onMouseLeave={() => setHover(null)} onBlur={(event: FocusEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHover(null);
      }}
    >
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 id={headingId} className="m-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
          People
        </h3>
        <button type="button" aria-pressed={drawing} onClick={() => setDrawing((d) => !d)} className={SMALL}>
          {drawing ? "Cancel" : "Tag someone"}
        </button>
      </div>
      {!onPhoto && (list.length > 0 || drawing) ? (
        <FacePhoto item={item} boxes={list.map((f) => ({ id: f.id, box: f.box }))} focus={hover} showAll={drawing} {...(drawing ? { onDraw: (box: FaceBox) => setNaming({ box }) } : {})} />
      ) : null}
      {/* Always there, so a screen reader hears the instruction when drawing starts. */}
      <p role="status" className={drawing ? "m-0 text-[12px] text-[var(--ink-2)]" : "sr-only"}>
        {drawing ? (onPhoto ? "Drag a box around the face on the photo, then name it. Esc stops." : "Drag a box around the face, then name it.") : ""}
      </p>
      {faces !== null && list.length === 0 && !drawing ? <p className="m-0 text-[12.5px] text-[var(--ink-2)]">No faces found in this photo.</p> : null}
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {list.map((face) => (
          <li key={face.id} className="flex items-center gap-2 rounded-[var(--radius-list)] px-1 py-0.5" onMouseEnter={() => setHover(face.id)} onFocus={() => setHover(face.id)}>
            <FaceCircle src={face.thumb} size={28} />
            {face.person ? (
              <AppLink href={personHref(face.person)} onClick={onNavigate} className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink)] no-underline hover:underline">
                {face.personName || "Unnamed person"}
              </AppLink>
            ) : face.suggested ? (
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
                <span className="truncate">{face.suggested.name || "Same person"}?</span>
                <button type="button" className={SMALL} onClick={() => void answer(face, { person: face.suggested?.id ?? "" })}>
                  Yes
                </button>
                <button type="button" className={SMALL} onClick={() => void answer(face, { reject: face.suggested?.id ?? "" })}>
                  No
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setNaming({ face })} className="min-w-0 flex-1 border-0 bg-transparent p-0 text-left text-[13px] text-[var(--coral-ink)] hover:underline">
                Who is this?
              </button>
            )}
            {face.manual ? (
              <button type="button" aria-label="Remove this tag" onClick={() => void remove(face)} className="flex h-6 w-6 items-center justify-center rounded-full border-0 bg-transparent text-[var(--ink-2)] hover:bg-[var(--hover)]">
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {naming ? (
        <NameDialog
          title="Who is this?"
          onClose={() => {
            setNaming(null);
            setDrawing(false);
          }}
          onSubmit={saveName}
        />
      ) : null}
    </section>
  );
}
