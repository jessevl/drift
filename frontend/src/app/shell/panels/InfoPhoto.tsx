/**
 * @file InfoPhoto.tsx
 * @description The Photo section of the Info panel, for photos and videos: when it was taken, where (the place name in the viewer's language, with a small Map link to the Places map of that day), then the camera, lens, exposure and focal length. Rows without a value are left out, and so is the section when none has one.
 * Used by: InfoPanel (the side panel and Quick Look's info).
 */
import { AppLink } from '@frameer/shell/AppLink';
import { exifRows } from '@/items/quicklook/exifRows';
import { usePhotoPlace } from '@/items/location/usePhotoPlace';
import { useItemMeta } from '@/items/quicklook/useItemFacts';
import type { Item } from '@/items/types';
import type { LineName } from '@frameer/icons/LineIcon';
import { isMedia, mapHrefOfDay, takenLabel } from './infoFacts';
import { PanelSection, Property } from './infoParts';
import { ROW_LINK } from './infoStyles';

/** The line icon of each camera fact. */
const EXIF_LINE: Record<string, LineName> = { Camera: 'photos', Lens: 'focus', Exposure: 'quickview', 'Focal length': 'visual' };

export function InfoPhoto({ item, onNavigate }: { item: Item; onNavigate?: (() => void) | undefined }) {
  const meta = useItemMeta(item);
  const place = usePhotoPlace(item);
  if (!isMedia(item)) return null;
  const taken = takenLabel(item);
  const map = mapHrefOfDay(item);
  const camera = exifRows(meta);
  if (!taken && !place && camera.length === 0) return null;
  return (
    <PanelSection title="Photo" testId="info-photo">
      {taken ? (
        <Property line="today" label="Taken" testId="prop-taken">
          <span className="truncate">{taken}</span>
        </Property>
      ) : null}
      {place ? (
        <Property line="places" label="Place" testId="prop-place">
          <span className="min-w-0 truncate" title={place.info || place.label}>
            {place.label}
          </span>
          {map ? (
            <AppLink href={map} onClick={onNavigate} aria-label={`Show ${place.label} on the map`} className={`${ROW_LINK} flex-none`}>
              Map
            </AppLink>
          ) : null}
        </Property>
      ) : null}
      {camera.map((row) => (
        <Property key={row.label} line={EXIF_LINE[row.label] ?? 'photos'} label={row.label}>
          <span className="truncate" title={row.value}>
            {row.value}
          </span>
        </Property>
      ))}
    </PanelSection>
  );
}
