/**
 * @file AlbumRulesEditor.tsx
 * @description The rule editor of a smart album: the same rule builder as smart folders with the kinds fixed to Photos, a live count while the rules change, and Cancel and Save. Nothing is saved until Save.
 * Based on features/smart/SmartEditor
 *
 * Used by: AlbumView.
 */
import { useMemo, useState } from "react";
import { toastError, toastSuccess } from "@frameer/components";
import type { AlbumInfo } from "@/api/albumsApi";
import { emptySmartDoc, readSmartDoc, type SmartDoc } from "@/items/smartDoc";
import { offlineUpdateItem } from "@/sync/adapter";
import { countLabelOf } from "@/items/smart/matchCount";
import { RuleBuilder } from "@/items/smart/RuleBuilder";
import { useSmartResults } from "@/items/smart/useSmartResults";

const BUTTON =
  "h-[34px] rounded-[10px] px-3.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

/** The rules a smart album starts from: photos only. */
function photosOnly(doc: SmartDoc): SmartDoc {
  return { ...doc, show: ["photo"] };
}

export function AlbumRulesEditor({
  albumId,
  info,
  onDone,
}: {
  albumId: string;
  info: AlbumInfo;
  /** Called after Save (true) or Cancel (false). */
  onDone: (saved: boolean) => void;
}) {
  const stored = useMemo(
    () => photosOnly(readSmartDoc(info.rules) ?? emptySmartDoc()),
    [info.rules],
  );
  const [draft, setDraft] = useState<SmartDoc>(stored);
  const results = useSmartResults(useMemo(() => ({ doc: draft }), [draft]));
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);

  const save = async () => {
    if (results.error) {
      toastError(`Fix the rules first: ${results.error}`);
      return;
    }
    try {
      await offlineUpdateItem(albumId, {
        doc: {
          version: 1,
          kind: "smart",
          ...(info.cover ? { cover: info.cover } : {}),
          rules: photosOnly(draft),
        },
      });
      toastSuccess("Saved the album's rules");
      onDone(true);
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not save the rules");
    }
  };

  return (
    <section
      aria-label="Edit the album's rules"
      data-testid="album-rules-editor"
      className="flex flex-col gap-3 px-6 pb-4 max-md:px-3"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex h-[22px] items-center rounded-full bg-[var(--paper-3)] px-2.5 text-xs font-semibold text-[var(--ink-2)]">
          Editing rules
        </span>
        <span role="status" className="text-[13px] text-[var(--ink-2)]">
          {countLabelOf(results.total, results.capped, results.loading)} right now
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => onDone(false)}
          className={`${BUTTON} border border-[var(--line-2)] bg-[var(--paper)] font-medium text-[var(--ink)] hover:bg-[var(--hover)]`}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => void save()}
          className={`${BUTTON} bg-[var(--coral-strong)] font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 disabled:opacity-50`}
        >
          Save rules
        </button>
      </div>
      <RuleBuilder doc={draft} onChange={(next) => setDraft(photosOnly(next))} lockedShow />
      {results.error ? (
        <p role="alert" className="text-sm text-[var(--coral-ink)]">
          {results.error}
        </p>
      ) : null}
      {results.plan && results.plan !== "indexed" ? (
        <p className="text-xs text-[var(--ink-2)]">
          This rule is broad. Add a date, a tag or a place to keep it fast.
        </p>
      ) : null}
    </section>
  );
}
