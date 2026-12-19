/**
 * @file AboutBase.tsx
 * @description The side panel of a base when no record is open: its description, the four numbers (records, fields, views, size), the fields with their types (each opens the field in this panel) and a "+ Field" button (the new-field form), who edited it last and where it is embedded, its time zone, its recent imports (with Undo), and its recent activity. One scroll, no tabs.
 * Used by: the base side panel.
 */
import { useEffect, useState } from 'react';
import { AppLink } from '@frameer/shell/AppLink';
import { fetchItemActivity, type ActivityEntry } from '@/api/homeApi';
import { describeActivity } from '@/items/activityText';
import { hrefOf } from '@/items/hrefs';
import { useBacklinks } from '@/items/links/useBacklinks';
import { asListed } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { Avatar } from '@/items/ui/Avatar';
import { EditedBy } from '@/items/ui/EditedBy';
import { editorOf } from '@/items/ui/editedByLine';
import { ItemName } from '@/items/ui/ItemName';
import { formatBytes, relativeTime } from '@/lib/format';
import { liveFields, type BaseDoc, type FieldDef } from '@/items/bases/types';
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import { useAuthStore } from '@/stores/authStore';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { baseDescription } from '../docOps';
import { FieldTypeIcon } from '../fieldIcons';
import { fieldTypeLabel } from '../fieldLabels';
import { baseRowCount } from '../rowCount';
import { BaseTimeZone } from './BaseTimeZone';
import { showField } from './showField';
import { RecentImports } from '../transfer/RecentImports';

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
const FOCUS = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

/** The few recent things people did to the base, newest first. */
function RecentActivity({ item }: { item: Item }) {
  const me = useAuthStore((s) => s.user?.id);
  const [loaded, setLoaded] = useState<{ id: string; entries: ActivityEntry[] } | null>(null);
  useEffect(() => {
    let current = true;
    fetchItemActivity(item.id)
      .then((page) => current && setLoaded({ id: item.id, entries: page.items.slice(0, 6) }))
      .catch(() => current && setLoaded({ id: item.id, entries: [] }));
    return () => {
      current = false;
    };
  }, [item.id, item.updated]);
  const entries = loaded?.id === item.id ? loaded.entries : null;
  return (
    <section className="flex flex-col gap-1.5" aria-label="Activity">
      <h3 className={KICKER}>Activity</h3>
      {entries === null ? (
        <p className="text-[13px] text-[var(--ink-2)]">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-[13px] text-[var(--ink-2)]">Nothing has happened to this base yet.</p>
      ) : (
        entries.map((entry) => (
          <p key={entry.id} className="text-[13px] leading-[18px] text-[var(--ink-2)]">
            <b className="font-semibold text-[var(--ink)]">{entry.actor === me ? 'You' : entry.actorName || 'Someone'}</b> {describeActivity(entry)} · {relativeTime(entry.created)}
          </p>
        ))
      )}
    </section>
  );
}

/** A field of the list: its type icon, name and type. */
function FieldRow({ field }: { field: FieldDef }) {
  return (
    <>
      <FieldTypeIcon type={field.type} className="h-4 w-4 text-[var(--ink-2)]" />
      <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{field.name}</span>
      <span className="flex-shrink-0 text-xs text-[var(--ink-2)]">{fieldTypeLabel(field)}</span>
    </>
  );
}

export function AboutBase({ item, doc, readOnly }: { item: Item; doc: BaseDoc; readOnly: boolean }) {
  const loadedRows = useBaseRecordStore((s) => s.rows.length);
  const editor = editorOf(item);
  const editorName = usePeopleStore(selectPersonName(editor));
  const links = useBacklinks(item.id, item.updated);
  useEffect(() => {
    void usePeopleStore.getState().load(item.workspace);
  }, [item.workspace]);

  const fields = liveFields(doc);
  const description = baseDescription(doc);
  const stats = [
    { label: 'records', value: (baseRowCount(item) || loadedRows).toLocaleString() },
    { label: 'fields', value: String(fields.length) },
    { label: 'views', value: String(doc.viewOrder.length) },
    { label: 'size', value: item.size > 0 ? formatBytes(item.size) : '0 B' },
  ];

  return (
    <div data-testid="base-about" className="flex flex-col gap-4 px-[18px] pb-[18px] pt-4">
      <p className="text-[13.5px] leading-5 text-[var(--ink-2)]" data-testid="about-description">
        {description || 'No description yet. Add one under the name.'}
      </p>
      <dl className="grid grid-cols-4 gap-1.5">
        {stats.map((stat) => (
          <div key={stat.label} className="flex flex-col gap-px rounded-xl bg-[var(--paper-2)] p-2">
            <dd className="text-[17px] font-bold text-[var(--ink)]">{stat.value}</dd>
            <dt className="text-[11.5px] text-[var(--ink-2)]">{stat.label}</dt>
          </div>
        ))}
      </dl>
      <section className="flex flex-col gap-1" aria-label="Fields">
        <div className="flex items-center">
          <h3 className={`${KICKER} flex-1`}>Fields</h3>
          {!readOnly ? (
            <button type="button" data-testid="about-add-field" onClick={() => showField({ kind: 'new' })} className={`rounded-full px-2 py-0.5 text-[12.5px] font-semibold text-[var(--coral-ink)] hover:bg-[var(--hover)] ${FOCUS}`}>
              + Field
            </button>
          ) : null}
        </div>
        <ul>
          {fields.map((field) => (
            <li key={field.id}>
              {readOnly ? (
                <span className="flex h-8 items-center gap-2.5 px-2 text-[13.5px]">
                  <FieldRow field={field} />
                </span>
              ) : (
                <button type="button" aria-label={`Edit ${field.name} field`} onClick={() => showField({ kind: 'field', id: field.id })} className={`flex h-8 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-[13.5px] hover:bg-[var(--hover)] ${FOCUS}`}>
                  <FieldRow field={field} />
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <BaseTimeZone baseId={item.id} doc={doc} readOnly={readOnly} />
      <RecentImports baseId={item.id} version={item.updated} readOnly={readOnly} />
      <section className="flex flex-col gap-1.5" aria-label="People and links">
        <h3 className={KICKER}>People and links</h3>
        {editor !== '' ? (
          <div className="flex min-h-[38px] items-center gap-2.5 rounded-xl bg-[var(--paper-2)] px-2.5 text-[13px]">
            <Avatar userId={editor} name={editorName} size="md" />
            <span className="min-w-0 truncate text-[var(--ink)]">
              Edited by <EditedBy item={item} />
            </span>
          </div>
        ) : null}
        {(links ?? []).map((link) => {
          const listed = asListed(link);
          return (
            <AppLink key={link.id} href={hrefOf(link)} className={`flex min-h-[38px] items-center gap-2.5 rounded-xl bg-[var(--paper-2)] px-2.5 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] ${FOCUS}`}>
              Embedded in&nbsp;
              <ItemName name={listed.name} type={listed.type} />
            </AppLink>
          );
        })}
        {editor === '' && (links ?? []).length === 0 ? <p className="text-[13px] text-[var(--ink-2)]">Nobody has edited this base, and no page embeds it.</p> : null}
      </section>
      <RecentActivity item={item} />
    </div>
  );
}
