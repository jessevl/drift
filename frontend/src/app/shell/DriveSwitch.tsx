/**
 * @file DriveSwitch.tsx
 * @description The Files | Photos switch, which is the phone bar's title at the top of the Drive tab: the two words side by side at heading size, the one you are in in ink with a short coral marker under it that slides to the other. Photos is a part of the Drive, so it is one tap away here instead of in Spaces. On Home, the page the Drive tab opens, neither is marked: it is above both.
 * Each word keeps the width of its bold form, so nothing moves when the weight changes. The marker starts where the word starts: it lives in the Files button, whose full width is the distance to Photos, so nothing has to be measured.
 * Used by: PhoneStageHeader.
 */
import { useRouter } from '@tanstack/react-router';
import { photosHref } from '@/lib/photosZoom';
import { driveSideOf, type DriveSide } from './driveSwitchPaths';

const SIDES: ReadonlyArray<{ side: DriveSide; label: string; to: string }> = [
  { side: 'files', label: 'Files', to: '/drive' },
  { side: 'photos', label: 'Photos', to: photosHref('all') },
];

export function DriveSwitch({ pathname }: { pathname: string }) {
  const router = useRouter();
  const current = driveSideOf(pathname);
  return (
    <div role="group" aria-label="Files or Photos" data-testid="drive-switch" className="flex flex-none items-center">
      {SIDES.map(({ side, label, to }) => {
        const on = side === current;
        return (
          <button
            key={side}
            type="button"
            aria-pressed={on}
            onClick={on ? undefined : () => router.history.push(to)}
            className={`relative h-[var(--bar-height,56px)] rounded-[var(--radius-tab)] px-2 text-[21px] tracking-[-0.025em] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${on ? 'font-bold text-[var(--ink)]' : 'font-medium text-[var(--ink-2)]'}`}
          >
            {/* The unseen bold copy holds the width. */}
            <span data-label={label} className="grid justify-items-start after:invisible after:h-0 after:overflow-hidden after:font-bold after:content-[attr(data-label)]">
              {label}
            </span>
            {side === 'files' ? (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-x-0 bottom-[7px] flex px-2 transition-[transform,opacity] duration-[var(--dur-base)] ease-[var(--ease-out)] ${current === 'photos' ? 'translate-x-full' : ''} ${current === null ? 'opacity-0' : ''}`}
              >
                <span className="h-[3px] w-[18px] rounded-full bg-[var(--coral)]" />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
