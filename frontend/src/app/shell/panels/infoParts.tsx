/**
 * @file infoParts.tsx
 * @description The parts every section of the Info panel is built from, following the suite's panel conventions (Yard's `PanelSection` and `Property`, Harbour's grey property rows): a section is a `<section>` named by an uppercase kicker over its rows; a property row is Frameer's `PropertyRow` with a neutral (`--ink-2`) line icon, since coral marks actions, the current item and selection only; and the "when · who" text of the Modified and Created rows.
 * Used by: InfoPanel, InfoRows, InfoPhoto, InfoTags.
 */
import type { ReactNode } from 'react';
import type { LineName } from '@frameer/icons/LineIcon';
import { PropertyRow } from '@frameer/components/ui/PropertyRow';
import { relativeTime } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { KICKER } from './infoStyles';

/** A section of the panel: a kicker over its rows. Left out by its caller when it has nothing to show. */
export function PanelSection({ title, children, testId, aside }: { title: string; children: ReactNode; testId?: string; aside?: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2" data-testid={testId}>
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className={KICKER}>{title}</h3>
        {aside}
      </div>
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  );
}

interface PropertyProps {
  line: LineName;
  label: string;
  children: ReactNode;
  testId?: string | undefined;
}

/** A property row: the neutral line icon, the label in `--ink-2` and the value on the right. */
export function Property({ line, label, children, testId }: PropertyProps) {
  return (
    <PropertyRow line={line} tone="grey" label={label} {...(testId ? { testId } : {})}>
      {children}
    </PropertyRow>
  );
}

/** "Today", "2 hours ago" and who did it. */
export function When({ time, userId }: { time: string; userId: string }) {
  const who = usePeopleStore(selectPersonName(userId));
  const me = useAuthStore((s) => s.user?.id);
  return (
    <span className="truncate">
      {relativeTime(time)}
      {userId !== '' && who !== 'Someone' ? ` · ${userId === me ? 'You' : who}` : ''}
    </span>
  );
}
