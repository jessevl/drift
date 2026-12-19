/**
 * @file RecentPageCard.tsx
 * @description A recent page on the Pages home as a card: its cover with the icon tile over its lower edge (or, with no cover, a quiet tint with the icon), the name, the first lines of text without the title, and who edited it last and when. While the page is renamed the card shows a text field instead of a link.
 *
 * Used by: PagesLanding.
 */
import { Link } from '@tanstack/react-router';
import { useAssetUrl } from '@/editor/assets';
import { EditableName } from '@/items/children/parts';
import { parseCover, wavePalette, DEFAULT_WAVES } from '@/items/cover';
import { hueVar, toHue } from '@frameer/lib/hues';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { Avatar } from '@/items/ui/Avatar';
import { editedByLine, editorOf } from '@/items/ui/editedByLine';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';
import { Waves } from './cover/CoverBand';
import { excerptBody } from './excerpt';

const CARD = 'flex h-full flex-col overflow-hidden rounded-[18px] border border-[var(--line)] bg-[var(--paper)]';

/** The header of a card: the page's cover, or, with none, a quiet tint of the page's color (gray by default) with its icon. */
function CardHeader({ page }: { page: Item }) {
  const cover = parseCover(page.cover);
  const url = useAssetUrl(cover?.kind === 'image' ? cover.src : null);
  if (!cover) {
    const hue = toHue(page.color) ?? 'gray';
    return (
      <div data-testid="recent-header" className="flex h-[72px] flex-none items-center px-4" style={{ background: `color-mix(in srgb, ${hueVar(hue, 'fill')} 70%, var(--paper-2))` }}>
        <ItemGlyph item={page} size="md" />
      </div>
    );
  }
  return (
    <div aria-hidden="true" data-testid="recent-cover" className="relative h-[72px] flex-none overflow-hidden bg-[var(--paper-2)]">
      {cover.kind === 'image' && url ? <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
      {cover.kind === 'waves' ? <Waves palette={wavePalette(cover.value) ?? DEFAULT_WAVES} /> : null}
    </div>
  );
}

export function RecentPageCard({ page }: { page: Item }) {
  const renaming = useRenameStore(isRenamingOn(page.id, 'stage'));
  const editor = usePeopleStore(selectPersonName(editorOf(page)));
  const cover = parseCover(page.cover) !== null;
  const details = (
    <>
      <CardHeader page={page} />
      <div className={`flex flex-1 flex-col gap-1.5 px-4 pb-3.5 ${cover ? '-mt-4' : 'pt-3'}`}>
        {cover ? (
          <span className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-[var(--paper)] shadow-[0_0_0_1px_var(--line)]">
            <ItemGlyph item={page} size="sm" />
          </span>
        ) : null}
        <EditableName item={page} className="text-[15px] font-semibold text-[var(--ink)]" />
        <span className="line-clamp-2 min-h-9 text-[12.5px] leading-[18px] text-[var(--ink-2)]">{excerptBody(page)}</span>
        <span data-testid="item-time" className="mt-auto flex items-center gap-1.5 text-xs text-[var(--ink-2)]">
          {editorOf(page) !== '' ? <Avatar userId={editorOf(page)} name={editor} size="sm" /> : null}
          {editedByLine(editor, page.updated)}
        </span>
      </div>
    </>
  );
  if (renaming) return <div className={CARD}>{details}</div>;
  return (
    <Link to="/i/$id" params={{ id: page.id }} className={`${CARD} transition-shadow duration-[var(--dur-quick)] hover:shadow-[var(--shadow-pill)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none`}>
      {details}
    </Link>
  );
}
