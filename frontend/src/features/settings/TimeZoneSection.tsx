/**
 * @file TimeZoneSection.tsx
 * @description Settings › Profile, Time zone: a row of Frameer's settings kit that shows the zone and opens in place to the picker: "Automatic (<the browser's zone>)" by default, or a zone chosen from a searchable list. It decides which day is "today" for Memories (On this day); a photo's own day is where it was taken. Saving refreshes the Memories cards without a reload.
 * Used by: ProfileSettings.
 */
import { useMemo, useState } from 'react';
import { toastError } from '@frameer/components';
import { FIELD, Row } from '@frameer/settings';
import { requestErrorMessage, useAuthStore } from '@/stores/authStore';
import { useMemoriesStore } from '@/stores/memoriesStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { allTimeZones, browserTimeZone, filterTimeZones } from '@/lib/timeZone';

const OPTION =
  'flex w-full items-center justify-between gap-3 rounded-[var(--radius-list)] px-3 py-1.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-selected:bg-[var(--paper-3)] aria-selected:font-medium';

export function TimeZoneSection() {
  const zone = useAuthStore((s) => s.user?.timezone ?? '');
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const automatic = browserTimeZone();
  const zones = useMemo(() => allTimeZones(), []);
  const shown = useMemo(() => filterTimeZones(zones, query), [zones, query]);

  const choose = async (next: string) => {
    if (next === zone || saving) return;
    setSaving(true);
    try {
      await updateProfile({ timezone: next });
      // Which On this day card is today depends on the zone: reload the cards now, no page reload needed.
      if (workspace) {
        const memories = useMemoriesStore.getState();
        void memories.load(workspace, false);
        if (memories.all[workspace]) void memories.load(workspace, true);
      }
    } catch (error) {
      toastError(requestErrorMessage(error, 'Could not save the time zone'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Row line="globe" label="Time zone" hint="Memories use it for today" value={zone === '' ? `Automatic${automatic ? ` (${automatic})` : ''}` : zone.replace(/_/g, ' ')} testId="time-zone">
      <label className="block text-[12.5px] font-medium text-[var(--ink-2)]" htmlFor="time-zone-search">
        Search time zones
      </label>
      <input id="time-zone-search" type="search" className={FIELD} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Lisbon, Tokyo, New York" />
      <ul role="listbox" aria-label="Time zone" data-testid="time-zone-list" className="max-h-56 overflow-y-auto">
        {query.trim() === '' ? (
          <li role="presentation">
            <button type="button" role="option" aria-selected={zone === ''} disabled={saving} className={OPTION} onClick={() => void choose('')}>
              <span>Automatic{automatic ? ` (${automatic})` : ''}</span>
            </button>
          </li>
        ) : null}
        {shown.map((name) => (
          <li key={name} role="presentation">
            <button type="button" role="option" aria-selected={zone === name} disabled={saving} className={OPTION} onClick={() => void choose(name)}>
              <span>{name.replace(/_/g, ' ')}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="px-3 py-2 text-sm text-[var(--ink-2)]">No time zone matches.</li> : null}
      </ul>
    </Row>
  );
}
