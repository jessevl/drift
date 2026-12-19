/**
 * @file NewAlbumDialog.tsx
 * @description The one dialog that makes an album: a segment picks Album or Smart album (an album group, made from the chevron, has just a name and a place). A smart album shows the rule rows (the smart folder's builder, kinds fixed to Photos) and a live count of the photos that match. The place defaults to the album group you are in, else Photos > Albums (made on first use), and Change opens the folder picker.
 *
 * Used by: the item overlay host (opened through newAlbumStore).
 */
import { useMemo, useState } from "react";
import { Modal, ModalFooter, toastError } from "@frameer/components";
import { useRouter } from "@tanstack/react-router";
import { itemHref } from "@/items/hrefs";
import { countLabelOf } from "@/items/smart/matchCount";
import { RuleBuilder } from "@/items/smart/RuleBuilder";
import { useSmartResults } from "@/items/smart/useSmartResults";
import { emptySmartDoc, type SmartDoc } from "@/items/smartDoc";
import { useDestinationPickerStore } from "@/stores/destinationPickerStore";
import { selectSnapshot, useItemsStore } from "@/stores/itemsStore";
import {
  useNewAlbumStore,
  type NewAlbumKind,
  type NewAlbumRequest,
} from "@/stores/newAlbumStore";
import { breadcrumbs } from "@/stores/selectors/tree";
import {
  addToAlbum,
  createAlbumGroup,
  createManualAlbum,
  createSmartAlbum,
} from "./albumActions";
import { ALBUMS_FOLDER, PHOTOS_FOLDER } from "./albumsFolder";

const DEFAULT_NAME: Record<NewAlbumKind, string> = {
  album: "New album",
  smart: "New smart album",
  group: "New group",
};

function startDoc(request: NewAlbumRequest): SmartDoc {
  const empty = emptySmartDoc();
  return {
    ...empty,
    show: ["photo"],
    root: { ...empty.root, rules: [...(request.rules ?? [])] },
  };
}

/** "Photos > Albums > Trips": the folder's trail, or the default place while none is chosen. */
function placeLabel(place: string | undefined): string {
  if (place === undefined) return `${PHOTOS_FOLDER} › ${ALBUMS_FOLDER}`;
  const snapshot = selectSnapshot(useItemsStore.getState());
  const here = snapshot.byId[place];
  if (!here) return "Workspace";
  return [
    ...breadcrumbs(snapshot, place).map((crumb) => crumb.name),
    here.name,
  ].join(" › ");
}

function Form({ request }: { request: NewAlbumRequest }) {
  const router = useRouter();
  const close = useNewAlbumStore((s) => s.close);
  const [kind, setKind] = useState<NewAlbumKind>(request.kind);
  const [name, setName] = useState(request.name ?? DEFAULT_NAME[request.kind]);
  const [doc, setDoc] = useState<SmartDoc>(() => startDoc(request));
  const [place, setPlace] = useState<string | undefined>(request.parent);
  const [busy, setBusy] = useState(false);
  const results = useSmartResults(
    useMemo(() => (kind === "smart" ? { doc } : null), [kind, doc]),
  );

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    if (kind === "smart" && results.error) {
      toastError(`Fix the rules first: ${results.error}`);
      return;
    }
    // The dialog answers at once; the album is made behind it.
    setBusy(true);
    close();
    const photos =
      kind === "album" && request.photos && request.photos.length > 0
        ? request.photos
        : null;
    try {
      const made =
        kind === "group"
          ? await createAlbumGroup(trimmed, place)
          : kind === "smart"
            ? await createSmartAlbum(
                trimmed,
                doc.root.rules,
                place,
                doc.root.op,
              )
            : await createManualAlbum(trimmed, place);
      const open = () => router.history.push(itemHref(made.id));
      // Made from a selection: stay where you were; the toast says what happened and opens the album. Otherwise the new album opens.
      if (photos) await addToAlbum(made, photos, undefined, open);
      else open();
    } catch (error) {
      toastError(
        error instanceof Error && error.message
          ? error.message
          : "Could not make it",
      );
    }
  };

  const changePlace = () =>
    useDestinationPickerStore
      .getState()
      .requestChoose("Choose where it lives", (folderId) => setPlace(folderId));

  const title = kind === "group" ? "New album group" : "New album";
  // Made from a selection it is just a name: no kind switch and no folder language (the Albums page's dialog keeps both).
  const fromSelection = (request.photos?.length ?? 0) > 0;
  return (
    <Modal
      isOpen
      onClose={close}
      title={title}
      size={kind === "smart" ? "lg" : "md"}
      footer={
        <ModalFooter
          onCancel={close}
          onSubmit={() => void create()}
          submitLabel="Create"
          submitDisabled={!name.trim() || busy}
          isSubmitting={busy}
        />
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        {kind === "group" || fromSelection ? null : (
          <div
            role="group"
            aria-label="Kind"
            className="flex w-fit gap-0.5 rounded-full border border-[var(--line-2)] p-0.5"
          >
            {(["album", "smart"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => {
                  // A name nobody typed follows the kind.
                  if (name === DEFAULT_NAME[kind])
                    setName(DEFAULT_NAME[option]);
                  setKind(option);
                }}
                className={`h-8 rounded-full px-3.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  kind === option
                    ? "bg-[var(--paper-3)] font-semibold text-[var(--ink)]"
                    : "text-[var(--ink-2)] hover:bg-[var(--hover)]"
                }`}
              >
                {option === "album" ? "Album" : "Smart album"}
              </button>
            ))}
          </div>
        )}
        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-[var(--ink-2)]">
          Name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            className="h-10 rounded-[10px] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[14px] font-normal text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
        </label>
        {kind === "smart" ? (
          <>
            <RuleBuilder
              doc={doc}
              onChange={(next) => setDoc({ ...next, show: ["photo"] })}
              lockedShow
            />
            <p role="status" className="text-[13px] text-[var(--ink-2)]">
              {countLabelOf(results.total, results.capped, results.loading)}{" "}
              right now
            </p>
            {results.error ? (
              <p role="alert" className="text-sm text-[var(--coral-ink)]">
                {results.error}
              </p>
            ) : null}
          </>
        ) : null}
        {fromSelection ? null : (
          <p className="flex items-center gap-2 text-[13px] text-[var(--ink-2)]">
            <span>
              Lives in{" "}
              <span className="font-medium text-[var(--ink)]">
                {placeLabel(place)}
              </span>
            </span>
            <button
              type="button"
              onClick={changePlace}
              className="rounded-md px-1.5 py-0.5 font-medium text-[var(--coral-ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              Change
            </button>
          </p>
        )}
      </form>
    </Modal>
  );
}

export function NewAlbumDialog() {
  const request = useNewAlbumStore((s) => s.request);
  // Keyed by the request so each opening starts from its own seed.
  return request ? (
    <Form key={JSON.stringify(request)} request={request} />
  ) : null;
}
