/**
 * @file LayoutPanel.tsx
 * @description The Layout section of a non-grid view's settings in the side panel: the field (and date bucket) that makes kanban columns, which columns are shown and their WIP limits, the card cover, the cover field and card size of a gallery, the date fields of a calendar (layers), the start, end, dependency, grouping (its lanes, as the Group pill sets them) and zoom of a timeline, and which fields a card shows. Settings are saved in the view, so they follow it for everyone.
 * Used by: the view settings in the side panel (Customize › Layout).
 */
import { liveFields, type BaseDoc, type FieldDef, type ViewDef } from '@/items/bases/types';
import { setViewConfig, setViewGroups } from '../docOps';
import { getTodayISO } from '@/lib/dateUtils';
import { usePeopleStore } from '@/stores/peopleStore';
import { columnsOf, isColumnField } from '../views/kanbanModel';
import { calendarConfig, galleryConfig, isCoverField, isDateField, isGroupable, kanbanConfig, timelineConfig } from '../views/viewConfig';
import { Select } from '@frameer/components/ui';

const SELECT = 'h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';

interface Props {
  /** The base's own id: a dependency field is a relation to this base. */
  baseId: string;
  doc: BaseDoc;
  view: ViewDef;
  onChange: (change: (doc: BaseDoc) => BaseDoc) => void;
}

function FieldSelect({ label, value, fields, none, onChange }: { label: string; value: string; fields: FieldDef[]; none?: string; onChange: (id: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
      {label}
      <Select aria-label={label} value={value} onChange={(v) => onChange(v)} className={SELECT}>
        {none !== undefined ? <Select.Option value="">{none}</Select.Option> : null}
        {fields.map((f) => (
          <Select.Option key={f.id} value={f.id}>
            {f.name}
          </Select.Option>
        ))}
      </Select>
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function LayoutPanel({ baseId, doc, view, onChange }: Props) {
  const set = (patch: Record<string, unknown>) => onChange((d) => setViewConfig(d, view.id, patch));
  const fields = liveFields(doc);
  const cardFieldList = (chosen: string[], skip: string) => (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-xs text-[var(--ink-2)]">Fields on cards</legend>
      {fields
        .filter((f) => f.id !== doc.primaryField && f.id !== skip)
        .map((f) => (
          <Toggle key={f.id} label={f.name} checked={chosen.includes(f.id)} onChange={(on) => set({ cardFields: on ? [...chosen, f.id] : chosen.filter((x) => x !== f.id) })} />
        ))}
      <p className="text-xs text-[var(--ink-2)]">None chosen shows the first three.</p>
    </fieldset>
  );

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="layout-panel">
      {view.type === 'kanban' ? (
        <KanbanSettings doc={doc} view={view} set={set} cardFieldList={cardFieldList} />
      ) : null}
      {view.type === 'gallery'
        ? (() => {
            const cfg = galleryConfig(doc, view);
            return (
              <>
                <FieldSelect label="Cover field" value={cfg.coverField} fields={fields.filter(isCoverField)} none="No cover" onChange={(id) => set({ coverField: id })} />
                <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
                  Card size
                  <Select aria-label="Card size" value={cfg.size} onChange={(v) => set({ size: v })} className={SELECT}>
                    <Select.Option value="small">Small</Select.Option>
                    <Select.Option value="medium">Medium</Select.Option>
                    <Select.Option value="large">Large</Select.Option>
                  </Select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
                  Image fit
                  <Select aria-label="Image fit" value={cfg.fit} onChange={(v) => set({ fit: v })} className={SELECT}>
                    <Select.Option value="crop">Crop to fill</Select.Option>
                    <Select.Option value="fit">Fit inside</Select.Option>
                  </Select>
                </label>
                {cardFieldList(cfg.cardFields, cfg.coverField)}
              </>
            );
          })()
        : null}
      {view.type === 'calendar'
        ? (() => {
            const cfg = calendarConfig(doc, view);
            return (
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-xs text-[var(--ink-2)]">Date fields (layers)</legend>
                {fields.filter(isDateField).map((f) => (
                  <Toggle key={f.id} label={f.name} checked={cfg.dateFields.includes(f.id)} onChange={(on) => set({ dateFields: on ? [...cfg.dateFields, f.id] : cfg.dateFields.filter((x) => x !== f.id) })} />
                ))}
                {fields.filter(isDateField).length === 0 ? <p className="text-xs text-[var(--ink-2)]">Add a date field first.</p> : <p className="text-xs text-[var(--ink-2)]">The first layer is the one that dragging and adding write.</p>}
              </fieldset>
            );
          })()
        : null}
      {view.type === 'timeline'
        ? (() => {
            const cfg = timelineConfig(doc, view);
            const dates = fields.filter(isDateField);
            return (
              <>
                <FieldSelect label="Start field" value={cfg.startField} fields={dates} none="None" onChange={(id) => set({ startField: id })} />
                <FieldSelect label="End field" value={cfg.endField} fields={dates} none="Same as start" onChange={(id) => set({ endField: id })} />
                <FieldSelect label="Dependencies" value={cfg.dependencyField} fields={fields.filter((f) => f.type === 'relation' && (f.config.target === undefined || f.config.target === '' || f.config.target === baseId))} none="None" onChange={(id) => set({ dependencyField: id })} />
                <FieldSelect label="Group rows by" value={view.groups[0]?.field ?? ''} fields={fields.filter(isGroupable)} none="No groups" onChange={(id) => onChange((d) => setViewGroups(d, view.id, id ? [{ field: id, dir: 'asc' }] : []))} />
              </>
            );
          })()
        : null}
    </div>
  );
}

function KanbanSettings({ doc, view, set, cardFieldList }: { doc: BaseDoc; view: ViewDef; set: (patch: Record<string, unknown>) => void; cardFieldList: (chosen: string[], skip: string) => React.ReactNode }) {
  const cfg = kanbanConfig(doc, view);
  const field = doc.fields[cfg.groupField];
  const names = usePeopleStore((s) => s.names);
  const columns = field ? columnsOf({ field, bucket: cfg.bucket }, doc, [], field.type === 'member' ? Object.keys(names) : [], getTodayISO()) : [];
  const setLimit = (key: string, text: string) => {
    const n = Math.floor(Number(text));
    const next = { ...cfg.wipLimits };
    if (text.trim() === '' || !Number.isFinite(n) || n <= 0) delete next[key];
    else next[key] = n;
    set({ wipLimits: next });
  };
  return (
    <>
      <FieldSelect label="Columns by" value={cfg.groupField} fields={liveFields(doc).filter(isColumnField)} onChange={(id) => set({ groupField: id, hiddenColumns: [], collapsed: [], wipLimits: {} })} />
      {field?.type === 'date' ? (
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          One column per
          <Select aria-label="One column per" value={cfg.bucket} onChange={(v) => set({ bucket: v, hiddenColumns: [], collapsed: [], wipLimits: {} })} className={SELECT}>
            <Select.Option value="day">Day</Select.Option>
            <Select.Option value="week">Week</Select.Option>
            <Select.Option value="month">Month</Select.Option>
            <Select.Option value="quarter">Quarter</Select.Option>
            <Select.Option value="year">Year</Select.Option>
          </Select>
        </label>
      ) : null}
      <FieldSelect label="Card cover" value={cfg.coverField} fields={liveFields(doc).filter(isCoverField)} none="No cover" onChange={(id) => set({ coverField: id })} />
      {columns.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-xs text-[var(--ink-2)]">Columns shown and WIP limits</legend>
          {columns.map((c) => (
            <div key={c.key || 'none'} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <Toggle label={c.label} checked={!cfg.hiddenColumns.includes(c.key)} onChange={(on) => set({ hiddenColumns: on ? cfg.hiddenColumns.filter((k) => k !== c.key) : [...cfg.hiddenColumns, c.key] })} />
              </span>
              <input
                type="number"
                min={1}
                inputMode="numeric"
                aria-label={`WIP limit of ${c.label}`}
                placeholder="Limit"
                defaultValue={cfg.wipLimits[c.key] ?? ''}
                onBlur={(e) => setLimit(c.key, e.target.value)}
                className="h-7 w-16 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]"
              />
            </div>
          ))}
          <p className="text-xs text-[var(--ink-2)]">A column over its limit shows a warning; cards still move.</p>
        </fieldset>
      ) : null}
      <p className="text-xs text-[var(--ink-2)]">Group with the Group pill to add swimlanes.</p>
      {cardFieldList(cfg.cardFields, cfg.groupField)}
    </>
  );
}
