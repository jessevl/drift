/**
 * @file SmartSettings.tsx
 * @description The settings column of the smart folder editor: the view (List, Grid, Board, Calendar), where it shows (Pinned on the rail, Today as a filter) as 38 x 22 switches, the count badge (Needs attention or Quiet), and two notes: what dropping something on it does and what sharing it means.
 *
 * Used by: the editor.
 */
import { SegmentedControl } from '@frameer/components';
import { setDisplay, setPlacement } from '@/items/smart/builder';
import type { SmartDoc, SmartView } from '@/items/smartDoc';

interface Props {
  doc: SmartDoc;
  onChange: (doc: SmartDoc) => void;
}

const PLACES: Array<{ key: 'rail' | 'today'; label: string }> = [
  { key: 'rail', label: 'Pinned on the rail' },
  { key: 'today', label: 'Today, as a filter' },
];

/** A 38 x 22 switch, coral when on. */
function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`flex h-[22px] w-[38px] flex-none items-center rounded-full p-0.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${checked ? 'justify-end bg-[var(--coral)]' : 'justify-start bg-[var(--line-2)]'}`}
    >
      <span className="h-[18px] w-[18px] rounded-full bg-white shadow-sm" />
    </button>
  );
}

function Kicker({ children }: { children: string }) {
  return <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{children}</h3>;
}

export function SmartSettings({ doc, onChange }: Props) {
  return (
    <aside aria-label="Settings" className="flex w-full flex-col gap-5 lg:w-[300px] lg:flex-none">
      <section className="flex flex-col gap-2">
        <Kicker>View</Kicker>
        <SegmentedControl<SmartView>
          options={[
            { value: 'list', label: 'List' },
            { value: 'grid', label: 'Grid' },
            { value: 'board', label: 'Board' },
            { value: 'calendar', label: 'Calendar' },
          ]}
          value={doc.display.view}
          onChange={(view) => onChange(setDisplay(doc, { view }))}
        />
      </section>

      <section className="flex flex-col gap-2.5">
        <Kicker>Show it in</Kicker>
        {PLACES.map((place) => (
          <div key={place.key} className="flex items-center justify-between gap-3 text-sm text-[var(--ink)]">
            <span>{place.label}</span>
            <Switch label={place.label} checked={doc.placement[place.key]} onChange={(checked) => onChange(setPlacement(doc, { [place.key]: checked }))} />
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-2">
        <Kicker>Count badge</Kicker>
        <div role="radiogroup" aria-label="Count badge" className="flex flex-col gap-2">
          {(
            [
              { value: 'attention', label: 'Needs attention', hint: 'A coral count while something matches', pill: 'bg-[var(--coral)] text-white' },
              { value: 'quiet', label: 'Quiet', hint: 'A grey number', pill: 'bg-[var(--paper-3)] text-[var(--ink-2)]' },
            ] as const
          ).map((option) => {
            const on = doc.placement.badge === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onChange(setPlacement(doc, { badge: option.value }))}
                className={`flex items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${on ? 'border-[var(--coral-line)] bg-[var(--coral-soft)]' : 'border-[var(--line)] hover:bg-[var(--hover)]'}`}
              >
                <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold ${option.pill}`}>6</span>
                <span className="flex flex-col">
                  <span className="font-medium text-[var(--ink)]">{option.label}</span>
                  <span className="text-xs text-[var(--ink-2)]">{option.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-1.5">
        <Kicker>When you drop something here</Kicker>
        <p className="text-sm text-[var(--ink)]">It’s tagged tax, so it matches. Its location doesn’t change.</p>
        <p className="text-xs text-[var(--ink-2)]">Rules that can’t be set (like Kind) are skipped.</p>
      </section>

      <section className="flex flex-col gap-1.5">
        <Kicker>Sharing</Kicker>
        <p className="text-sm text-[var(--ink-2)]">Share the question, not the answers: everyone sees their own matches, only from items they can open.</p>
      </section>
    </aside>
  );
}
