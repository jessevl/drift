/**
 * @file UnnamedFaces.tsx
 * @description "Not yet named" on the People page: every face that belongs to nobody yet, best quality first, as round crops with the count in the header and one line on how People learns. A face opens a dialog with a larger crop, the name field (names of existing people are offered while typing; an existing name files the face under that person), "Open photo" and "Not a face". Pages load as the end of the list scrolls into view; crops load lazily and off-screen faces skip rendering.
 * Used by: PeopleView.
 */
import { useEffect, useRef, useState } from "react";
import { toastError } from "@frameer/components";
import { answerFace, type Face } from "@/api/facesApi";
import { fetchItem } from "@/api/itemsApi";
import { FaceCircle } from "@/items/people/FaceCircle";
import { NameDialog } from "@/items/people/NameDialog";
import { useFacesStore } from "@/stores/facesStore";
import { useQuickLookStore } from "@/stores/quickLookStore";
import type { UnnamedFacesState } from "./useUnnamedFaces";

const FACE = 72;
const GRID = "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-x-2 gap-y-3 p-0";
const LINK = "h-7 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[12.5px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

interface UnnamedFacesProps {
  workspace: string;
  state: UnnamedFacesState;
  /** Names of the people that exist, offered while typing. */
  names: readonly string[];
  /** Called after an answer, so the lists above reload. */
  onAnswered: () => Promise<void>;
  headingClass: string;
}

export function UnnamedFaces({ workspace, state, names, onAnswered, headingClass }: UnnamedFacesProps) {
  const { faces, total, hasMore, failed, loadMore, remove } = state;
  const [naming, setNaming] = useState<Face | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = end.current;
    if (!target || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadMore, faces.length]);

  const answered = async (face: Face, body: Parameters<typeof answerFace>[2]) => {
    await answerFace(workspace, face.id, body);
    remove(face.id);
    void useFacesStore.getState().refresh(workspace);
    await onAnswered();
  };
  const openPhoto = async (face: Face) => {
    try {
      const item = await fetchItem(face.item);
      if (!item) throw new Error("The photo is not there any more");
      setNaming(null);
      useQuickLookStore.getState().openFor([item], item.id);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not open the photo");
    }
  };

  if (total === 0 || (total === null && !failed)) return null;
  return (
    <section aria-labelledby="unnamed-h" data-testid="unnamed-faces" className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
        <h2 id="unnamed-h" className={headingClass}>
          Not yet named{total !== null ? <span className="ml-2 tabular-nums" data-testid="unnamed-count">{total.toLocaleString("en-US")}</span> : null}
        </h2>
        <span className="text-[13px] text-[var(--ink-2)]">Name a face and Drift finds them in your other photos.</span>
      </div>
      <ul className={GRID}>
        {faces.map((face) => (
          <li key={face.id} className="flex justify-center [contain-intrinsic-size:auto_80px] [content-visibility:auto]">
            <button type="button" aria-label="Name this face" onClick={() => setNaming(face)} className="rounded-full border-0 bg-transparent p-1 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              <FaceCircle src={face.thumb} size={FACE} />
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="m-0 text-[13px] text-[var(--ink-2)]">
          Some faces did not load.{" "}
          <button type="button" onClick={() => void loadMore()} className="border-0 bg-transparent p-0 font-medium text-[var(--coral-ink)] underline">
            Retry
          </button>
        </p>
      ) : null}
      {hasMore ? <div ref={end} className="h-8" aria-hidden="true" /> : null}
      {naming ? (
        <NameDialog
          title="Who is this?"
          suggestions={names}
          lead={
            <span className="flex justify-center">
              <FaceCircle src={naming.thumb} size={120} />
            </span>
          }
          actions={
            <span className="flex gap-2">
              <button type="button" className={LINK} onClick={() => void openPhoto(naming)}>
                Open photo
              </button>
              <button
                type="button"
                className={LINK}
                onClick={() => {
                  const face = naming;
                  setNaming(null);
                  void answered(face, { hide: true }).catch((error: unknown) => toastError(error instanceof Error ? error.message : "That did not work"));
                }}
              >
                Not a face
              </button>
            </span>
          }
          onClose={() => setNaming(null)}
          onSubmit={(name) => answered(naming, { name })}
        />
      ) : null}
    </section>
  );
}
