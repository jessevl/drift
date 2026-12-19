/**
 * @file InfoName.tsx
 * @description The item's name at the top of the side panel's Info, as a field to rename it in place: a click (or Enter on it) turns the name into the same text field rows use (Enter saves, Escape cancels; only the base name is edited, the extension stays). Clashes in the folder are resolved by the server with a " (2)" suffix. System folders keep their names, so theirs is plain text.
 * Why here: the open item's header names it through the breadcrumb, whose click opens Move; the panel is the plain place to rename any item, open or selected.
 * Used by: InfoCard (side panel).
 */
import { RenameField } from '@/items/children/parts';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import type { NameContext } from '@/items/registry';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';

const NAME = 'text-[15px] font-semibold text-[var(--ink)]';

export function InfoName({ item, context }: { item: Item; context?: NameContext }) {
  const renaming = useRenameStore(isRenamingOn(item.id, 'info'));
  if (item.system !== '') {
    return (
      <p className={`truncate ${NAME}`}>
        <ItemName name={item.name} type={item.type} context={context} />
      </p>
    );
  }
  if (renaming) return <RenameField item={item} className={`h-8 w-full !text-[15px] font-semibold`} />;
  return (
    <button
      type="button"
      title="Rename"
      aria-label={`Rename ${item.name}`}
      data-testid="info-name"
      onClick={() => useRenameStore.getState().start(item.id, 'info')}
      className={`-mx-1.5 block max-w-[calc(100%+0.75rem)] truncate rounded-[var(--radius-tree)] px-1.5 text-left outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${NAME}`}
    >
      <ItemName name={item.name} type={item.type} context={context} />
    </button>
  );
}
