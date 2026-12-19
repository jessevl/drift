/**
 * @file FilterPanel.tsx
 * @description The filter editor: a nested tree of conditions joined with "all" or "any", edited in place (not a modal). Each condition is a field, an operator of that field's type and a value the operator needs; groups nest three levels. In a popover it sets its own width and padding; inside a section of the side panel (`inline`) it takes the section's.
 * Used by: the base toolbar's Filter popover, a base embed's and the dashboard filter bar's popovers, and the chart settings and color rules in the side panel.
 */
import { Plus, Trash2 } from '@/items/icons/lucide';
import { optionsOf } from '@/items/bases/format';
import { MAX_FILTER_DEPTH, appendAt, newCondition, nodeAt, operatorsFor, removeAt, replaceAt, toggleGroupMode, type FilterPath, type OperatorDef } from '@/items/bases/filterOps';
import { liveFields, type BaseDoc, type FieldDef, type FilterNode } from '@/items/bases/types';
import { Select } from '@frameer/components/ui';

const SELECT = 'h-8 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';
const INPUT = 'h-8 w-28 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)]';

function ValueInput({ field, def, value, onChange }: { field: FieldDef; def: OperatorDef; value: unknown; onChange: (v: unknown) => void }) {
  switch (def.value) {
    case 'none':
      return null;
    case 'text':
      return <input aria-label="Value" className={INPUT} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />;
    case 'number':
    case 'days':
      return <input aria-label="Value" type="number" className={`${INPUT} w-24`} value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
    case 'date':
      return <input aria-label="Value" type="date" className={`${INPUT} w-36`} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />;
    case 'numberRange':
    case 'dateRange': {
      const pair = Array.isArray(value) ? value : [];
      const type = def.value === 'numberRange' ? 'number' : 'date';
      const parse = (v: string) => (type === 'number' ? (v === '' ? undefined : Number(v)) : v);
      return (
        <span className="flex items-center gap-1">
          <input aria-label="From" type={type} className={`${INPUT} w-28`} value={String(pair[0] ?? '')} onChange={(e) => onChange([parse(e.target.value), pair[1]])} />
          <input aria-label="To" type={type} className={`${INPUT} w-28`} value={String(pair[1] ?? '')} onChange={(e) => onChange([pair[0], parse(e.target.value)])} />
        </span>
      );
    }
    case 'option':
      return (
        <Select aria-label="Value" className={SELECT} value={typeof value === 'string' ? value : ''} onChange={(v) => onChange(v)}>
          <Select.Option value="">Choose…</Select.Option>
          {optionsOf(field).map((o) => (
            <Select.Option key={o.id} value={o.id}>
              {o.name}
            </Select.Option>
          ))}
        </Select>
      );
    case 'options': {
      const picked = Array.isArray(value) ? (value as string[]) : [];
      return (
        <span className="flex flex-wrap gap-2">
          {optionsOf(field).map((o) => (
            <label key={o.id} className="flex items-center gap-1 text-[13px] text-[var(--ink)]">
              <input type="checkbox" checked={picked.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...picked, o.id] : picked.filter((x) => x !== o.id))} />
              {o.name}
            </label>
          ))}
        </span>
      );
    }
  }
}

interface NodeProps {
  doc: BaseDoc;
  root: FilterNode;
  path: FilterPath;
  onChange: (next: FilterNode) => void;
}

function Leaf({ doc, root, path, onChange }: NodeProps) {
  const node = nodeAt(root, path);
  if (!node || !('field' in node)) return null;
  const fields = liveFields(doc).filter((f) => operatorsFor(f, doc).length > 0);
  const field = doc.fields[node.field];
  const ops = field ? operatorsFor(field, doc) : [];
  const def = ops.find((o) => o.op === node.op) ?? ops[0];
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="filter-condition">
      <Select aria-label="Field" className={SELECT} value={node.field} onChange={(v) => { const f = doc.fields[v]; if (f) onChange(replaceAt(root, path, newCondition(f, doc))); }}>
        {fields.map((f) => (
          <Select.Option key={f.id} value={f.id}>
            {f.name}
          </Select.Option>
        ))}
      </Select>
      <Select aria-label="Operator" className={SELECT} value={def?.op ?? ''} onChange={(v) => onChange(replaceAt(root, path, { field: node.field, op: v }))}>
        {ops.map((o) => (
          <Select.Option key={o.op} value={o.op}>
            {o.label}
          </Select.Option>
        ))}
      </Select>
      {field && def ? <ValueInput field={field} def={def} value={node.value} onChange={(v) => onChange(replaceAt(root, path, { field: node.field, op: def.op, value: v }))} /> : null}
      <button type="button" aria-label="Remove condition" onClick={() => onChange(removeAt(root, path))} className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)]">
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

function Group({ doc, root, path, onChange }: NodeProps) {
  const node = nodeAt(root, path);
  if (!node || 'field' in node) return null;
  const kids = 'all' in node ? node.all : node.any;
  const mode = 'all' in node ? 'all' : 'any';
  const first = liveFields(doc).find((f) => operatorsFor(f, doc).length > 0);
  return (
    <div className={path.length > 0 ? 'rounded-lg border border-[var(--line)] p-2' : ''} data-testid="filter-group">
      <div className="mb-2 flex items-center gap-2 text-[13px] text-[var(--ink-2)]">
        <span>Match</span>
        <Select aria-label="Match mode" className={SELECT} value={mode} onChange={() => onChange(toggleGroupMode(root, path))}>
          <Select.Option value="all">all</Select.Option>
          <Select.Option value="any">any</Select.Option>
        </Select>
        <span>of these</span>
        {path.length > 0 ? (
          <button type="button" aria-label="Remove group" onClick={() => onChange(removeAt(root, path))} className="ml-auto flex h-7 w-7 items-center justify-center rounded-md hover:bg-[var(--hover)]">
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        {kids.map((child, i) => ('field' in child ? <Leaf key={i} doc={doc} root={root} path={[...path, i]} onChange={onChange} /> : <Group key={i} doc={doc} root={root} path={[...path, i]} onChange={onChange} />))}
      </div>
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={!first} onClick={() => first && onChange(appendAt(root, path, newCondition(first, doc)))} className="flex h-8 items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add condition
        </button>
        {path.length + 1 < MAX_FILTER_DEPTH ? (
          <button type="button" onClick={() => onChange(appendAt(root, path, { any: [] }))} className="flex h-8 items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add group
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function FilterPanel({ doc, filter, onChange, inline = false }: { doc: BaseDoc; filter: FilterNode; onChange: (next: FilterNode) => void; inline?: boolean }) {
  const empty = ('all' in filter ? filter.all : 'any' in filter ? filter.any : [filter]).length === 0;
  return (
    <div className={inline ? 'min-w-0' : 'w-[min(560px,92vw)] p-3'} data-testid="filter-panel">
      {empty ? <p className="mb-2 text-[13px] text-[var(--ink-2)]">No filters: every row is shown.</p> : null}
      <Group doc={doc} root={'field' in filter ? { all: [filter] } : filter} path={[]} onChange={onChange} />
    </div>
  );
}
