/**
 * @file RecurrencePanel.tsx
 * @description The picker for how a task repeats: six presets (daily, weekdays, weekly, every 2 weeks, monthly, yearly) with the seven weekdays as chips under Weekly (one tap for "every Tuesday"), a custom interval with weekday buttons, and Clear.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/RecurrenceSelector.tsx
 *
 * Only the picker's content is here; `PropertyPills` provides the pill and the floating panel around it. The mobile sheet
 * variant is gone (the panel floats on every size). The pattern is anchored to the task's due date.
 * Used by: the Repeat property of the task form and detail pane.
 */
import { useState } from 'react';
import dayjs from 'dayjs';
import { getTodayISO } from '@/lib/dateUtils';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import type { RecurrencePattern, RecurrenceType } from '../types';
import { Select } from '@frameer/components/ui';

interface Preset {
  id: string;
  label: string;
  pattern: Pick<RecurrencePattern, 'type' | 'interval'> & Partial<RecurrencePattern>;
}

const PRESETS: Preset[] = [
  { id: 'daily', label: 'Daily', pattern: { type: 'daily', interval: 1 } },
  { id: 'weekdays', label: 'Weekdays', pattern: { type: 'weekly', interval: 1, weekDays: [1, 2, 3, 4, 5] } },
  { id: 'weekly', label: 'Weekly', pattern: { type: 'weekly', interval: 1 } },
  { id: 'biweekly', label: 'Every 2 weeks', pattern: { type: 'weekly', interval: 2 } },
  { id: 'monthly', label: 'Monthly', pattern: { type: 'monthly', interval: 1, monthlyType: 'dayOfMonth' } },
  { id: 'yearly', label: 'Yearly', pattern: { type: 'yearly', interval: 1 } },
];

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** The week as it is read here, Monday first. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Which preset a pattern is, if any. A weekly repeat on one day other than the anchor's is the "another day" choice. */
function presetOf(value: RecurrencePattern | undefined, anchorDay: number): string | null {
  if (!value) return null;
  if (value.type === 'weekly' && value.interval === 1 && value.weekDays?.length === 1) return value.weekDays[0] === anchorDay ? 'weekly' : 'weekly-day';
  const match = PRESETS.find(({ pattern: p }) => {
    if (p.type !== value.type || p.interval !== value.interval) return false;
    if (p.weekDays) return p.weekDays.length === (value.weekDays?.length ?? 0) && p.weekDays.every((d) => value.weekDays?.includes(d));
    return !value.weekDays || value.weekDays.length === 0;
  });
  return match?.id ?? 'custom';
}

interface RecurrencePanelProps {
  value: RecurrencePattern | undefined;
  onChange: (pattern: RecurrencePattern | undefined) => void;
  /** The due date the pattern repeats from. */
  anchorDate: string | undefined;
  onClose: () => void;
}

export function RecurrencePanel({ value, onChange, anchorDate, onClose }: RecurrencePanelProps) {
  const [custom, setCustom] = useState(false);
  const [every, setEvery] = useState(value?.interval ?? 2);
  const [type, setType] = useState<RecurrenceType>(value?.type ?? 'daily');
  const [weekDays, setWeekDays] = useState<number[]>(value?.weekDays ?? []);
  const anchor = anchorDate || getTodayISO();
  const anchorDay = dayjs(anchor).day();
  const current = presetOf(value, anchorDay);

  if (custom) {
    const apply = () => {
      const pattern: RecurrencePattern = { type, interval: every, endType: 'never', anchorDate: anchor, completedCount: 0 };
      if (type === 'weekly' && weekDays.length > 0) pattern.weekDays = weekDays;
      if (type === 'monthly') pattern.monthlyType = 'dayOfMonth';
      onChange(pattern);
      onClose();
    };
    return (
      <div className="flex w-[264px] flex-col gap-3 p-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Custom repeat</span>
          <button type="button" onClick={() => setCustom(false)} className="rounded text-sm text-[var(--ink-2)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Back
          </button>
        </div>
        <div className="flex items-center gap-2 text-sm text-[var(--ink-2)]">
          <label htmlFor="recurrence-interval">Every</label>
          <input
            id="recurrence-interval"
            type="number"
            min={1}
            max={99}
            value={every}
            onChange={(event) => setEvery(Math.max(1, parseInt(event.target.value, 10) || 1))}
            className="h-8 w-14 rounded-lg border border-[var(--line-2)] bg-[var(--paper)] px-2 text-center text-sm text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          />
          <label htmlFor="recurrence-unit" className="sr-only">
            Unit
          </label>
          <Select
            id="recurrence-unit"
            value={type}
            onChange={(v) => setType(v as RecurrenceType)}
            className="h-8 rounded-lg border border-[var(--line-2)] bg-[var(--paper)] px-2 text-sm text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            <Select.Option value="daily">{every === 1 ? 'day' : 'days'}</Select.Option>
            <Select.Option value="weekly">{every === 1 ? 'week' : 'weeks'}</Select.Option>
            <Select.Option value="monthly">{every === 1 ? 'month' : 'months'}</Select.Option>
            <Select.Option value="yearly">{every === 1 ? 'year' : 'years'}</Select.Option>
          </Select>
        </div>
        {type === 'weekly' ? (
          <div role="group" aria-label="On these days" className="flex justify-center gap-1">
            {/* Monday first, as the chips under Weekly; the letter is drawn, the full day is the tooltip and the name read out. */}
            {WEEK_ORDER.map((index) => {
              const day = WEEKDAY_NAMES[index] ?? '';
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={weekDays.includes(index)}
                  aria-label={day}
                  title={day}
                  onClick={() => setWeekDays((days) => (days.includes(index) ? days.filter((d) => d !== index) : [...days, index].sort((a, b) => a - b)))}
                  className={`h-8 w-8 rounded-full text-xs font-semibold focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
                    weekDays.includes(index) ? 'bg-[var(--coral-strong)] text-white' : 'bg-[var(--paper-3)] text-[var(--ink-2)] hover:bg-[var(--active)]'
                  }`}
                >
                  {day.charAt(0)}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setCustom(false)} className="h-8 rounded-full px-3 text-sm text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Cancel
          </button>
          <button type="button" onClick={apply} className="h-8 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-medium text-white focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:outline-none">
            Apply
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-[252px]">
      <MenuList
        onDone={onClose}
        entries={[
          ...PRESETS.flatMap((preset): MenuEntry[] => {
            const entry: MenuEntry = {
              id: preset.id,
              // The weekday is named, so "every Tuesday" is one look away: Weekly on Tuesday.
              label: preset.id === 'weekly' ? `Weekly on ${WEEKDAY_NAMES[anchorDay]}` : preset.label,
              checked: current === preset.id,
              onSelect: () =>
                onChange({ ...preset.pattern, type: preset.pattern.type, interval: preset.pattern.interval, endType: 'never', anchorDate: anchor, completedCount: 0 }),
            };
            if (preset.id !== 'weekly') return [entry];
            // Every weekday sits under Weekly as a chip, so "every Tuesday" is one tap (no second level to open).
            const weeklyDay = value?.type === 'weekly' && value.interval === 1 ? (value.weekDays?.length === 1 ? value.weekDays[0] : value.weekDays?.length ? undefined : anchorDay) : undefined;
            return [
              entry,
              {
                id: 'weekly-day',
                label: 'Weekly on',
                onSelect: () => undefined,
                segments: {
                  value: weeklyDay === undefined ? '' : String(weeklyDay),
                  options: WEEK_ORDER.map((day) => ({ id: String(day), label: WEEKDAY_NAMES[day]?.charAt(0) ?? '', name: WEEKDAY_NAMES[day] ?? '' })),
                  onPick: (id) => {
                    onChange({ type: 'weekly', interval: 1, weekDays: [Number(id)], endType: 'never', anchorDate: anchor, completedCount: 0 });
                    onClose();
                  },
                },
              },
            ];
          }),
          { id: 'custom', label: 'Custom…', checked: current === 'custom', keepOpen: true, onSelect: () => setCustom(true) },
          ...(value ? [{ id: 'clear', label: 'Clear repeat', divider: true, onSelect: () => onChange(undefined) }] : []),
        ]}
      />
    </div>
  );
}
