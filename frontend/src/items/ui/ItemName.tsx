/**
 * @file ItemName.tsx
 * @description Draws an item's name: in Drive's file views the extension is dimmed ("Budget" + ".dpage"); everywhere else native extensions are hidden. Uploaded files always keep theirs.
 * Colour is --ink-2, not --ink-3: --ink-3 fails the 4.5:1 text contrast rule.
 * Why one component: callers must not each split the name.
 *
 * Used by: rows, tiles, trees, breadcrumbs, pickers, the palette, task rows, and the page, task-list and whiteboard headers.
 */
import type { ItemType } from '@/generated/itemTypes';
import { displayName, type NameContext } from '@/items/registry';

interface ItemNameProps {
  name: string;
  type: ItemType;
  className?: string;
  /** `drive` for Drive's file views (extension shown, dimmed); the default hides native extensions. */
  context?: NameContext;
}

/** The name as text, with the extension dimmed where it is shown. */
export function ItemName({ name, type, className = '', context = 'app' }: ItemNameProps) {
  const { text: base, ext } = displayName(name, type, context);
  return (
    <span className={`truncate ${className}`}>
      {base}
      {ext === '' ? null : <span className="font-normal text-[var(--ink-2)]">{ext}</span>}
    </span>
  );
}
