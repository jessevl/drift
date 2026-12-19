/**
 * @file RuleBuilder.tsx
 * @description The sentence builder of the smart folder editor: "Show [type chips] in [scope] where [all|any] of these are true", then one row per rule (field, operator, value, a muted note, remove), groups of "any of" rules, and "+ Add rule" / "+ Add group". A field is offered once a kind it applies to is shown. The whole list is a real form: every control is a labelled button, select or input.
 *
 * Used by: the editor.
 */
import { Calendar, Clock, Database, FileText, FolderOpen, Hash, HardDrive, Lock, MapPin, Star, Tag, User, UserCheck, X, CircleDot, Search, Type, type LucideIcon } from '@/items/icons/lucide';
import type { SmartShowKind } from '@/generated/smartFields';
import { ITEM_TYPE_SPECS } from '@/generated/itemTypes';
import { useItemsStore } from '@/stores/itemsStore';
import { shownName } from '@/items/registry';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import {
  addGroup,
  addRule,
  changeField,
  changeOp,
  removeNode,
  setGroupOp,
  setColumn,
  setScope,
  setValue,
  showRecords,
  toggleShow,
  type NodePath,
} from './builder';
import { ValueEditor } from './ValueEditors';
import { appliesTo, EVERYTHING_KINDS, fieldSpec, fieldsFor, isGroup, newRule, operatorsFor, ROW_KIND, showsRows, type SmartDoc, type SmartGroup, type SmartRule } from '@/items/smartDoc';
import { Select } from '@frameer/components/ui';

const KIND_LABELS: Record<SmartShowKind, string> = { file: 'Files', page: 'Pages', board: 'Boards', photo: 'Photos', folder: 'Folders', row: 'Records' };
/** The registry colour (or a glyph family class) that rings a type chip. */
const KIND_RING: Record<SmartShowKind, { color?: string; className?: string }> = {
  file: { className: 'glyph-document' },
  page: { color: ITEM_TYPE_SPECS.page.glyph.color },
  board: { color: ITEM_TYPE_SPECS.whiteboard.glyph.color },
  photo: { className: 'glyph-image' },
  folder: { color: ITEM_TYPE_SPECS.folder.glyph.color },
  row: { color: ITEM_TYPE_SPECS.base.glyph.color },
};
const FIELD_ICONS: Record<string, LucideIcon> = {
  kind: FileText,
  name: Type,
  text: Search,
  tag: Tag,
  person: User,
  modified: Clock,
  created: Clock,
  taken: Calendar,
  opened: FolderOpen,
  starred: Star,
  location: MapPin,
  size: HardDrive,
  place: MapPin,
  base: Database,
  cell_person: UserCheck,
  cell_date: Calendar,
  cell_option: CircleDot,
  cell_checkbox: CircleDot,
  cell_text: Type,
};

const SELECT = 'h-8 rounded-[9px] border border-[var(--line-2)] bg-[var(--paper)] px-2 text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

interface Props {
  doc: SmartDoc;
  onChange: (doc: SmartDoc) => void;
  /** The kinds to show are not the person's to change (a smart album shows photos only): the chips are drawn but off limits. */
  lockedShow?: boolean;
}

/** "Files only", "Pages only", ...: shown when a field applies to part of what is shown. */
function onlyLabel(rule: SmartRule, show: readonly SmartShowKind[]): string | null {
  const field = fieldSpec(rule.field);
  const op = field?.ops.find((o) => o.id === rule.op);
  if (!field || !op) return null;
  const shown = show.length === 0 ? EVERYTHING_KINDS : show;
  const matching = shown.filter((kind) => appliesTo(field, op, kind));
  if (matching.length === 0 || matching.length === shown.length) return null;
  return `${matching.map((kind) => KIND_LABELS[kind]).join(' and ')} only`;
}

function RuleRow({ rule, path, doc, onChange }: { rule: SmartRule; path: NodePath; doc: SmartDoc; onChange: (doc: SmartDoc) => void }) {
  const field = fieldSpec(rule.field);
  const op = field?.ops.find((o) => o.id === rule.op);
  const Icon = FIELD_ICONS[rule.field] ?? Hash;
  const fields = fieldsFor(doc.show);
  const ops = field ? operatorsFor(field, doc.show) : [];
  const only = onlyLabel(rule, doc.show);
  const label = `${field?.label ?? rule.field} ${op?.label ?? rule.op}`;
  const unknown = !field || !op;
  return (
    <div role="group" aria-label={`Rule: ${label}`} data-testid="smart-rule" className="flex flex-wrap items-center gap-2">
      <span className="relative flex items-center">
        <Icon className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--ink-2)]" strokeWidth={1.8} aria-hidden="true" />
        <Select aria-label="Field" value={rule.field} onChange={(v) => onChange(changeField(doc, path, v))} className={`${SELECT} bg-[var(--paper-3)] pl-7`}>
          {unknown ? <Select.Option value={rule.field}>{rule.field} (unknown)</Select.Option> : null}
          {fields.map((f) => (
            <Select.Option key={f.id} value={f.id}>
              {f.label}
            </Select.Option>
          ))}
          {field && !fields.some((f) => f.id === field.id) ? <Select.Option value={field.id}>{field.label}</Select.Option> : null}
        </Select>
      </span>
      <Select aria-label={`${field?.label ?? rule.field} operator`} value={rule.op} onChange={(v) => onChange(changeOp(doc, path, v))} className={`${SELECT} font-normal text-[var(--ink-2)]`}>
        {unknown ? <Select.Option value={rule.op}>{rule.op} (unknown)</Select.Option> : null}
        {ops.map((o) => (
          <Select.Option key={o.id} value={o.id}>
            {o.label}
          </Select.Option>
        ))}
        {op && !ops.some((o) => o.id === op.id) ? <Select.Option value={op.id}>{op.label}</Select.Option> : null}
      </Select>
      {field?.column ? (
        <input
          aria-label={`${label}: field name`}
          value={rule.column ?? ''}
          placeholder="Field name"
          title="The field of each base, by name (Assignee, Due…)"
          onChange={(event) => onChange(setColumn(doc, path, event.target.value))}
          className={`${SELECT} w-36 font-normal`}
        />
      ) : null}
      {op ? <ValueEditor kind={op.value} value={rule.value} label={label} onChange={(value) => onChange(setValue(doc, path, value))} /> : null}
      {only ? (
        <span className="inline-flex h-6 items-center gap-1 rounded-[7px] bg-[var(--paper-3)] px-2 text-xs font-semibold text-[var(--ink-2)]">
          <Lock className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />
          {only}
        </span>
      ) : null}
      <button type="button" aria-label={`Remove rule: ${label}`} onClick={() => onChange(removeNode(doc, path))} className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-3)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
}

function OpSelect({ value, label, onChange }: { value: 'all' | 'any'; label: string; onChange: (op: 'all' | 'any') => void }) {
  return (
    <Select aria-label={label} value={value} onChange={(v) => onChange(v as 'all' | 'any')} className="h-[26px] rounded-lg bg-[var(--ink)] px-2 text-[12.5px] font-semibold text-[var(--paper)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
      <Select.Option value="all">all</Select.Option>
      <Select.Option value="any">any</Select.Option>
    </Select>
  );
}

function AddRule({ doc, path, label, onAdd }: { doc: SmartDoc; path: NodePath; label: string; onAdd: (field: string) => void }) {
  void path;
  return (
    <Select
      aria-label={label}
      value=""
      onChange={(v) => v && onAdd(v)}
      className="h-8 cursor-pointer rounded-lg bg-transparent px-1 text-[13px] font-medium text-[var(--coral-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      <Select.Option value="">{label}</Select.Option>
      {fieldsFor(doc.show).map((f) => (
        <Select.Option key={f.id} value={f.id}>
          {f.label}
        </Select.Option>
      ))}
    </Select>
  );
}

function GroupBox({ group, path, doc, onChange }: { group: SmartGroup; path: NodePath; doc: SmartDoc; onChange: (doc: SmartDoc) => void }) {
  return (
    <div role="group" aria-label="Group of rules" data-testid="smart-group-box" className="flex flex-col gap-2 rounded-xl border border-dashed border-[var(--line-2)] bg-[var(--paper-2)] p-2.5">
      <div className="flex items-center gap-2 text-sm text-[var(--ink-2)]">
        <OpSelect label="Match all or any of this group" value={group.op} onChange={(op) => onChange(setGroupOp(doc, path, op))} />
        <span>of these are true</span>
        <button type="button" aria-label="Remove group" onClick={() => onChange(removeNode(doc, path))} className="ml-auto flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-3)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      <div className="flex flex-col gap-2">
        {group.rules.map((node, index) => (isGroup(node) ? null : <RuleRow key={index} rule={node} path={[...path, index]} doc={doc} onChange={onChange} />))}
      </div>
      <div>
        <AddRule doc={doc} path={path} label="+ Add rule to group" onAdd={(field) => onChange(addRule(doc, path, newRule(field, doc.show)))} />
      </div>
    </div>
  );
}

function ScopeButton({ doc, onChange }: { doc: SmartDoc; onChange: (doc: SmartDoc) => void }) {
  const folder = useItemsStore((s) => (doc.scope.kind === 'folder' ? s.byId[doc.scope.folder] : undefined));
  const scope = doc.scope;
  const where = scope.kind === 'workspace' ? 'Everywhere' : folder ? shownName(folder.name, folder.type) : 'Folder missing';
  const choose = () =>
    useDestinationPickerStore.getState().requestChoose('Show items in…', (id) => onChange(setScope(doc, id === '' ? { kind: 'workspace' } : { kind: 'folder', folder: id, subtree: scope.kind === 'folder' ? scope.subtree : true })));
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" aria-label={`Where to look: ${where}`} onClick={choose} className="flex h-[30px] items-center gap-1.5 rounded-[9px] bg-[var(--paper-3)] px-2.5 text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        {where}
      </button>
      {scope.kind === 'folder' ? (
        <>
          <label className="flex items-center gap-1.5 text-[13px] text-[var(--ink-2)]">
            <input type="checkbox" checked={scope.subtree} onChange={(event) => onChange(setScope(doc, { kind: 'folder', folder: scope.folder, subtree: event.target.checked }))} className="h-4 w-4 accent-[var(--coral)]" />
            Include subfolders
          </label>
          <button type="button" aria-label="Look everywhere" onClick={() => onChange(setScope(doc, { kind: 'workspace' }))} className="text-[13px] text-[var(--coral-ink)] underline-offset-2 hover:underline">
            Everywhere
          </button>
        </>
      ) : null}
    </span>
  );
}

export function RuleBuilder({ doc, onChange, lockedShow = false }: Props) {
  const rows = showsRows(doc);
  const shown = rows ? [] : doc.show.length === 0 ? EVERYTHING_KINDS : doc.show;
  const hasTypeRule = doc.root.rules.some((node) => !isGroup(node) && onlyLabel(node, doc.show) !== null);
  return (
    <section aria-label="Rules" className="flex flex-col gap-3 rounded-[18px] border border-[var(--line-2)] p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-[54px] text-[var(--ink-2)]">Show</span>
        <div role="group" aria-label="Kinds to show" className="flex flex-wrap gap-2">
          {[...EVERYTHING_KINDS, ROW_KIND].map((kind) => {
            const on = kind === ROW_KIND ? rows : shown.includes(kind);
            const ring = KIND_RING[kind];
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={on}
                disabled={lockedShow}
                // Records are shown on their own: their chip switches between records and everything else.
                onClick={() => onChange(kind === ROW_KIND ? showRecords(doc, !rows) : rows ? { ...doc, show: [kind] } : toggleShow(doc, kind, EVERYTHING_KINDS))}
                className={`${ring.className ?? ''} flex h-[30px] items-center gap-1.5 rounded-[9px] px-2.5 text-[13.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
                  on ? 'bg-[var(--paper)] text-[var(--ink)] shadow-[inset_0_0_0_1.5px_var(--glyph-fg)] disabled:opacity-100' : 'border border-dashed border-[var(--line-2)] bg-transparent text-[var(--ink-2)]'
                }`}
                style={ring.color ? ({ '--glyph-fg': ring.color } as React.CSSProperties) : undefined}
              >
                {KIND_LABELS[kind]}
              </button>
            );
          })}
        </div>
        <span className="ml-1.5 text-[var(--ink-2)]">in</span>
        <ScopeButton doc={doc} onChange={onChange} />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-[54px] text-[var(--ink-2)]">where</span>
        <OpSelect label="Match all or any rule" value={doc.root.op} onChange={(op) => onChange(setGroupOp(doc, [], op))} />
        <span className="text-[var(--ink-2)]">of these are true</span>
      </div>
      <div className="flex flex-col gap-2 pl-0 sm:pl-[62px]">
        {doc.root.rules.length === 0 ? <p className="text-[13px] text-[var(--ink-2)]">No rules yet: everything you chose to show matches.</p> : null}
        {doc.root.rules.map((node, index) =>
          isGroup(node) ? <GroupBox key={index} group={node} path={[index]} doc={doc} onChange={onChange} /> : <RuleRow key={index} rule={node} path={[index]} doc={doc} onChange={onChange} />,
        )}
        <div className="flex flex-wrap items-center gap-3">
          <AddRule doc={doc} path={[]} label="+ Add rule" onAdd={(field) => onChange(addRule(doc, [], newRule(field, doc.show)))} />
          <AddRule doc={doc} path={[]} label="+ Add group (any of)" onAdd={(field) => onChange(addGroup(doc, newRule(field, doc.show)))} />
        </div>
        {!hasTypeRule ? <p className="text-xs text-[var(--ink-2)]">Rules for one kind appear once that kind is shown.</p> : null}
      </div>
    </section>
  );
}
