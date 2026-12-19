/**
 * @file InfoRows.tsx
 * @description The parts of the Info panel that read from elsewhere: the Albums section of a photo or video (each album a link; left out while it is in none), the Linked from row (the items that link here; left out when none does) and the In bases row (the records whose page cells point here, each a "Show in base" link that opens the record; left out when none does). Both use the panel's neutral property rows.
 * Used by: InfoPanel.
 */
import { hrefOf, recordHref } from '@/items/hrefs';
import { albumName } from '@/items/albums/albumFacts';
import { useItemAlbums } from '@/items/albums/useItemAlbums';
import { useBacklinks } from '@/items/links/useBacklinks';
import { useLinkedRows } from '@/items/links/useLinkedRows';
import { asListed } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { AppLink } from '@frameer/shell/AppLink';
import { PanelSection, Property } from './infoParts';
import { useInfoNameContext } from './useInfoNameContext';

const LINK = 'rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function LinkedFrom({ item }: { item: Item }) {
  const links = useBacklinks(item.id, item.updated);
  const nameContext = useInfoNameContext();
  if (links === null || links.length === 0) return null;
  return (
    <Property line="copylink" label="Linked from">
      {links.map((link) => {
        const listed = asListed(link);
        return (
          <AppLink key={link.id} href={hrefOf(link)} className={LINK}>
            <ItemName name={listed.name} type={listed.type} context={nameContext} />
          </AppLink>
        );
      })}
    </Property>
  );
}

/** The records whose page or item cells point at the item: "Base › Record", opening the base with the record panel. */
export function InBases({ item }: { item: Item }) {
  const rows = useLinkedRows(item.id, item.updated);
  if (rows === null || rows.length === 0) return null;
  return (
    <Property line="bases" label="In bases" testId="prop-in-bases">
      {rows.map((row) => (
        <AppLink key={`${row.base}:${row.row}:${row.field}`} href={recordHref(row.base, row.row)} className={LINK} aria-label={`Show in base: ${row.baseName} › ${row.title || 'Untitled'}`}>
          {row.baseName} › {row.title || 'Untitled'}
        </AppLink>
      ))}
    </Property>
  );
}

/** The albums a photo or video is in, one row with a link each; nothing for other items and while it is in none. `onNavigate` lets Quick Look close itself first. */
export function InAlbums({ item, onNavigate, testId }: { item: Item; onNavigate?: (() => void) | undefined; testId?: string | undefined }) {
  const albums = useItemAlbums(item);
  if (albums === null || albums.length === 0) return null;
  return (
    <PanelSection title="Albums">
      <Property line="albums" label={albums.length === 1 ? 'In album' : 'In albums'} testId={testId ?? 'prop-in-albums'}>
        {albums.map((album) => (
          <AppLink key={album.id} href={hrefOf(album)} onClick={onNavigate} className={LINK}>
            {albumName(album)}
          </AppLink>
        ))}
      </Property>
    </PanelSection>
  );
}
