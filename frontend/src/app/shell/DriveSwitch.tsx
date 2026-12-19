/**
 * @file DriveSwitch.tsx
 * @description The Files | Photos switch at the top of the Drive tab on a phone. Photos is a part of the Drive, so it is one tap away here instead of in Spaces, and the switch shows which of the two you are in. It is drawn like Frameer's PhoneViewSwitch (one segmented row of 44 px targets on the floating material) and sits in the same chrome block, so content scrolls under it and `--phone-top` takes it in the same pass that mounts it. It scrolls away with the content: its box shrinks by `--switch-p` (useSwitchCollapse), so on the Photos timeline only the bar and the day header stay pinned. Files returns to the last Drive place (a folder, Recent, Starred), Photos to the timeline; nothing else is remembered.
 * Used by: AppShell's phone stage.
 */
import { useEffect, useRef } from 'react';
import { useRouter } from '@tanstack/react-router';
import { rememberDrivePlace, showsDriveSwitch, lastDrivePlace } from './driveSwitchPaths';
import { viewOfPath } from './views';
import { SWITCH_PX, useSwitchCollapse } from './useSwitchCollapse';

const BOX_STYLE = { height: `calc(${SWITCH_PX}px * (1 - var(--switch-p, 0)))`, opacity: 'calc(1 - var(--switch-p, 0) * 1.4)' } as const;

export function DriveSwitch({ pathname }: { pathname: string }) {
  const router = useRouter();
  const photos = viewOfPath(pathname) === 'photos';
  const shown = showsDriveSwitch(pathname);
  const box = useRef<HTMLDivElement>(null);
  useSwitchCollapse(box, shown, pathname);
  useEffect(() => {
    if (!photos && showsDriveSwitch(pathname)) rememberDrivePlace(pathname);
  }, [photos, pathname]);
  if (!shown) return null;
  const go = (to: string) => () => router.history.push(to);
  const segment = (label: string, on: boolean, to: string) => (
    <button
      type="button"
      onClick={on ? undefined : go(to)}
      aria-pressed={on}
      className={`h-11 flex-1 rounded-full text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${on ? 'bg-[var(--paper-3)] font-semibold text-[var(--ink)]' : 'font-medium text-[var(--ink-2)]'}`}
    >
      {label}
    </button>
  );
  return (
    // The box shrinks from 60 px (the switch and its 12 px margin) to nothing as the list scrolls, and the switch fades with it.
    <div ref={box} data-testid="drive-switch-box" className="overflow-hidden" style={BOX_STYLE}>
      <div role="group" aria-label="Files or Photos" data-testid="drive-switch" className="fr-switch-bar mx-3.5 mt-3 flex flex-shrink-0 items-center gap-0.5 rounded-full p-0.5">
        {segment('Files', !photos, lastDrivePlace())}
        {segment('Photos', photos, '/drive/photos')}
      </div>
    </div>
  );
}
