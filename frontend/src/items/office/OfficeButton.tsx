/**
 * @file OfficeButton.tsx
 * @description The "Edit" button of the file view for files the document editor opens (Word, Excel, PowerPoint): it opens the file in the editor's stage view. Offline the editor opens read-only.
 *
 * Used by: the file view (FileViewer).
 */
import { useRouter } from '@tanstack/react-router';
import { Pencil } from '@/items/icons/lucide';
import type { Item } from '@/items/types';
import { opensInOfficeEditor } from './officeSupport';
import { openInOfficeEditor } from './openInOfficeEditor';

/** The button, or nothing when the editor does not open this file. */
export function OfficeButton({ item }: { item: Item }) {
  const router = useRouter();
  if (!opensInOfficeEditor(item)) return null;
  return (
    <button
      type="button"
      onClick={() => openInOfficeEditor(item.id, (href) => router.history.push(href))}
      className="flex h-9 items-center gap-2 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-medium text-[var(--color-button-primary-text)] outline-none hover:brightness-105 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Pencil className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
      Edit
    </button>
  );
}
