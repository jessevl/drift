/**
 * @file FieldConfig.tsx
 * @description The settings of the computed and linked field types, shown in the field panel (a new field's form and an existing field's sections): a relation's target base and whether it holds several rows, a lookup's relation and looked-up field, a rollup's relation, field, aggregation and condition ("only rows where", a formula over the related rows), a formula's expression (the formula editor), and how a computed field shows its values by result type.
 * Used by: the field panel.
 */
import { useMemo } from 'react';
import { useItemsStore } from '@/stores/itemsStore';
import { useBaseDoc } from '@/stores/baseDocStore';
import { liveFields, type BaseDoc, type BaseRow, type FieldConfig as Config, type FieldDef, type FieldType } from '@/items/bases/types';
import { expressionToIds, expressionToNames } from '@/items/bases/formula/cells';
import { FormulaEditor } from '../formula/FormulaEditor';
import { ComputedFormat } from './ComputedFormat';
import { ROLLUP_AGGREGATES } from './fieldConfigModel';
import { Select } from '@frameer/components/ui';

const SELECT = 'h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';

interface Props {
  doc: BaseDoc;
  baseId: string;
  workspace: string | undefined;
  /** The field being edited, or null while adding one. */
  field: FieldDef | null;
  type: FieldType;
  config: Config;
  onChange: (config: Config) => void;
  /** Whether a new relation also creates its reverse field in the related base. */
  reverse?: boolean;
  onReverse?: (on: boolean) => void;
  sampleRows: BaseRow[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function FieldConfigEditor({ doc, baseId, workspace, field, type, config, onChange, reverse, onReverse, sampleRows }: Props) {
  const byId = useItemsStore((s) => s.byId);
  const bases = useMemo(() => Object.values(byId).filter((i) => i.type === 'base' && !i.deleted && i.workspace === workspace), [byId, workspace]);
  const relations = liveFields(doc).filter((f) => f.type === 'relation');
  const relation = doc.fields[str(config.relation)];
  const relatedBase = str(relation?.config.target) || baseId;
  const relatedDoc = useBaseDoc(type === 'lookup' || type === 'rollup' ? relatedBase : null);
  const set = (patch: Config) => onChange({ ...config, ...patch });

  if (type === 'relation') {
    return (
      <div className="flex flex-col gap-2" data-testid="relation-config">
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          Link to
          <Select aria-label="Related base" value={str(config.target) || baseId} onChange={(v) => set({ target: v })} className={SELECT} disabled={field !== null}>
            {bases.map((b) => (
              <Select.Option key={b.id} value={b.id}>
                {b.id === baseId ? 'This base' : b.name.replace(/\.dbase$/i, '')}
              </Select.Option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
          <input type="checkbox" checked={config.multiple !== false} onChange={(e) => set({ multiple: e.target.checked })} /> Allow several rows
        </label>
        {field === null && onReverse ? (
          <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
            <input type="checkbox" checked={reverse === true} onChange={(e) => onReverse(e.target.checked)} /> Also create the reverse field in the related base
          </label>
        ) : null}
      </div>
    );
  }

  if (type === 'lookup' || type === 'rollup') {
    const fields = relatedDoc ? liveFields(relatedDoc) : [];
    return (
      <div className="flex flex-col gap-2" data-testid="lookup-config">
        {relations.length === 0 ? <p className="text-xs text-[var(--ink-2)]">Add a link field first: a {type} reads through one.</p> : null}
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          Through the link field
          <Select aria-label="Link field" value={str(config.relation)} onChange={(v) => set({ relation: v, field: '' })} className={SELECT}>
            <Select.Option value="">Choose…</Select.Option>
            {relations.map((f) => (
              <Select.Option key={f.id} value={f.id}>
                {f.name}
              </Select.Option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          {type === 'lookup' ? 'Look up' : 'Of the field'}
          <Select aria-label="Related field" value={str(config.field)} onChange={(v) => set({ field: v })} className={SELECT} disabled={!relation}>
            <Select.Option value="">Choose…</Select.Option>
            {fields.map((f) => (
              <Select.Option key={f.id} value={f.id}>
                {f.name}
              </Select.Option>
            ))}
          </Select>
        </label>
        {type === 'rollup' ? (
          <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
            Only rows where (optional)
            <input
              aria-label="Only rows where"
              data-testid="rollup-where"
              className="h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 font-mono text-[13px] text-[var(--ink)]"
              placeholder={'{Status} = "Paid"'}
              disabled={!relatedDoc}
              defaultValue={relatedDoc ? expressionToNames(relatedDoc, str(config.where)) : str(config.where)}
              onChange={(e) => set({ where: relatedDoc ? expressionToIds(relatedDoc, e.target.value) : e.target.value })}
            />
          </label>
        ) : null}
        {type === 'rollup' ? (
          <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
            Calculate
            <Select aria-label="Aggregation" value={str(config.agg) || 'count'} onChange={(v) => set({ agg: v })} className={SELECT}>
              {ROLLUP_AGGREGATES.map((a) => (
                <Select.Option key={a.id} value={a.id}>
                  {a.label}
                </Select.Option>
              ))}
            </Select>
          </label>
        ) : null}
        <ComputedFormat doc={doc} field={field} type={type} config={config} set={set} />
      </div>
    );
  }

  if (type === 'formula') {
    return (
      <div className="flex flex-col gap-3">
        <FormulaEditor doc={doc} baseId={baseId} field={field} value={str(config.expression)} onChange={(expression) => set({ expression })} sampleRows={sampleRows} />
        <ComputedFormat doc={doc} field={field} type={type} config={config} set={set} />
      </div>
    );
  }
  return null;
}
