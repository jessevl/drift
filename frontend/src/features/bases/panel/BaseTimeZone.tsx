/**
 * @file BaseTimeZone.tsx
 * @description The time zone of a base in About this base: the day today() formulas use and the zone their after-midnight recompute follows. New bases take their creator's zone; an owner of the document can change it here. View filters keep the viewer's zone.
 * Used by: AboutBase.
 */
import { useMemo } from 'react';
import { Select } from '@frameer/components/ui';
import { allTimeZones } from '@/lib/timeZone';
import type { BaseDoc } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
const SELECT = 'h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';

export function BaseTimeZone({ baseId, doc, readOnly }: { baseId: string; doc: BaseDoc; readOnly: boolean }) {
  const zone = doc.timeZone || 'UTC';
  const zones = useMemo(() => {
    const all = allTimeZones();
    return all.includes(zone) ? all : [zone, ...all];
  }, [zone]);
  return (
    <section className="flex flex-col gap-1.5" aria-label="Time zone">
      <h3 className={KICKER}>Time zone</h3>
      {readOnly ? (
        <p className="text-[13px] text-[var(--ink)]" data-testid="base-time-zone">
          {zone}
        </p>
      ) : (
        <Select aria-label="Time zone of this base" className={SELECT} value={zone} data-testid="base-time-zone" onChange={(next) => void useBaseDocStore.getState().update(baseId, (d) => ({ ...d, timeZone: next }))}>
          {zones.map((z) => (
            <Select.Option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </Select.Option>
          ))}
        </Select>
      )}
      <p className="text-[12px] leading-4 text-[var(--ink-2)]">The day today() and now() formulas use; they are recomputed after midnight here.</p>
    </section>
  );
}
