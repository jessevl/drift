/**
 * @file EditingMark.tsx
 * @description The small "Editing" chip on a Drive row or tile whose file someone has open in the document editor; the people's names are its tooltip.
 *
 * Used by: the children views (next to the offline mark).
 */
import { useOfficePresenceStore } from '@/stores/officePresenceStore';
import { editorNames } from './officeSupport';

export function EditingMark({ itemId }: { itemId: string }) {
  const editors = useOfficePresenceStore((s) => s.byItem[itemId]);
  if (!editors || editors.length === 0) return null;
  return (
    <span
      title={`Being edited by ${editorNames(editors)}`}
      aria-label={`Being edited by ${editorNames(editors)}`}
      className="inline-flex h-5 flex-shrink-0 items-center gap-1 rounded-full border border-[var(--coral-line)] px-2 text-[11px] font-medium text-[var(--coral-ink)]"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[var(--coral)]" aria-hidden="true" />
      Editing
    </span>
  );
}
