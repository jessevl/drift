/**
 * @file PhoneStageHeader.tsx
 * @description The phone's docked bar (Frameer's PhoneHeader): Drift's mark at the left, or on a nested page a back chevron (no name: the title says where you are); then the title (always in the bar, never a large one under it: the open folder, section or item; on an open item it is a button (a 44 px tall target) that opens WhereSheet: the folders it is in, Move and Rename), the sync dot (AppSyncDot) and who has the open item open; at the right the tools (Focus where it applies, Search, More). At the top level of the Drive the title is the Files | Photos switch (DriveSwitch); a folder is named in the bar like any other page.
 * The bar's title is no heading: every view has its own, for screen readers.
 * Used by: the app shell's phone stage.
 */
import { useState } from 'react';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import { ChromeIcon } from '@frameer/components/ui/ChromeIcons';
import { PhoneHeader } from '@frameer/shell/PhoneHeader';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { AppSyncDot } from '@/sync/AppSyncDot';
import { ItemName } from '@/items/ui/ItemName';
import { shownName } from '@/items/registry';
import { DriftMark } from '../DriftMark';
import { useCrumbTrail } from './useCrumbTrail';
import { DriveSwitch } from './DriveSwitch';
import { showsDriveSwitch } from './driveSwitchPaths';
import { OpenItemPeople } from './OpenItemPeople';
import { PhoneTools } from './PhoneTools';
import { itemIdOfPath } from './views';
import { WhereSheet } from './WhereSheet';

export function PhoneStageHeader({ showFocus, onBrowse, browseLabel, browseInMore }: { showFocus: boolean; onBrowse?: () => void; browseLabel?: string; browseInMore?: boolean }) {
  const { pathname } = useLocation();
  const router = useRouter();
  // The trail also knows the folders the drive opened and, offline, the listing row a folder was opened from.
  const { trail } = useCrumbTrail();
  const nested = trail.length > 1;
  const last = trail[trail.length - 1];
  const title = last?.label ?? 'Drift';
  // An open item gets a title that opens where it is.
  const itemId = itemIdOfPath(pathname);
  const synced = useItemsStore(selectSnapshot);
  const item = itemId ? synced.byId[itemId] : undefined;
  const [whereOpen, setWhereOpen] = useState(false);
  return (
    <>
      <PhoneHeader
        title={title}
        center={
          item ? (
            <button type="button" className="fr-phead-title flex min-h-11 min-w-0 items-center gap-1" aria-haspopup="menu" aria-expanded={whereOpen} aria-label={`${last?.nameType ? shownName(title, last.nameType) : title}: where it is, move, rename`} data-testid="phone-title" onClick={() => setWhereOpen(true)}>
              {/* The extension dimmed, as everywhere a name shows. */}
              <span className="min-w-0 truncate">{last?.nameType ? <ItemName name={title} type={last.nameType} /> : title}</span>
              <ChromeIcon name="chevronDown" aria-hidden="true" className="h-3.5 w-3.5 flex-none text-[var(--ink-3)]" />
            </button>
          ) : showsDriveSwitch(pathname) ? (
            <DriveSwitch pathname={pathname} />
          ) : undefined
        }
        largeTitle={false}
        leading={
          <Link to="/" aria-label="Drift home" className="flex h-11 w-11 items-center justify-center">
            <DriftMark size={30} variant="inverted" />
          </Link>
        }
        back={nested ? { label: 'Back', onClick: () => router.history.back() } : undefined}
        status={
          <>
            <AppSyncDot />
            <OpenItemPeople />
          </>
        }
        tools={<PhoneTools onBrowse={onBrowse} browseLabel={browseLabel} browseInMore={browseInMore} showFocus={showFocus} />}
        scrollKey={pathname}
      />
      {item && whereOpen ? <WhereSheet item={item} trail={trail} onClose={() => setWhereOpen(false)} /> : null}
    </>
  );
}
