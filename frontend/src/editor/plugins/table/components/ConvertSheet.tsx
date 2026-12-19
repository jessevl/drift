/**
 * @file ConvertSheet.tsx
 * @description The confirmation sheet before a table becomes a database: the fields with the types they were read as, the row count, and what did not carry over. "Convert" replaces the table with the base; "Open as database" keeps the table.
 * Used by: the Table element.
 */
import { useMemo, useState } from 'react';
import { Modal, ModalFooter, toastError } from '@frameer/components';
import { tableToBase, type ConvertibleTable } from '@/lib/table/tableToBase';

export type ConvertMode = 'replace' | 'copy';

type Props = {
  table: ConvertibleTable;
  mode: ConvertMode;
  onClose: () => void;
  /** Makes the base and, for 'replace', swaps the table for it. */
  onConfirm: (conversion: ReturnType<typeof tableToBase>) => Promise<void>;
};

const TYPE_LABELS: Record<string, string> = {
  text: 'Text',
  longText: 'Long text',
  number: 'Number',
  date: 'Date',
  select: 'Select',
  multiSelect: 'Multi-select',
  checkbox: 'Checkbox',
  url: 'URL',
  email: 'Email',
  page: 'Page',
};

export function ConvertSheet({ table, mode, onClose, onConfirm }: Props) {
  const conversion = useMemo(() => tableToBase(table), [table]);
  const [busy, setBusy] = useState(false);
  const replacing = mode === 'replace';

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm(conversion);
      onClose();
    } catch (error) {
      toastError(error instanceof Error ? `Could not make the database: ${error.message}` : 'Could not make the database');
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={busy ? () => undefined : onClose}
      title={replacing ? 'Convert to database' : 'Open as database'}
      size="md"
      footer={<ModalFooter onCancel={onClose} onSubmit={() => void confirm()} submitLabel={replacing ? 'Convert' : 'Create database'} isSubmitting={busy} />}
    >
      <div className="flex flex-col gap-4 text-sm text-[var(--color-text-primary)]" data-testid="convert-sheet">
        <p className="text-[var(--color-text-secondary)]">
          {replacing
            ? 'The table becomes a database next to this page, and an embed of it takes the table’s place. Undo brings the table back.'
            : 'A database is made next to this page from this table. The table stays here as it is.'}
        </p>
        <p data-testid="convert-rows">
          {conversion.rows.length} {conversion.rows.length === 1 ? 'row' : 'rows'}, {conversion.fields.length} {conversion.fields.length === 1 ? 'field' : 'fields'}
        </p>
        <ul className="m-0 flex max-h-60 list-none flex-col gap-1 overflow-y-auto p-0" aria-label="Fields">
          {conversion.fields.map((field, index) => (
            <li key={field.id} className="flex items-center justify-between gap-3 rounded-md bg-[var(--color-surface-secondary)] px-3 py-1.5">
              <span className="min-w-0 truncate">{field.name}{index === 0 ? ' (primary)' : ''}</span>
              <span className="shrink-0 text-[var(--color-text-secondary)]">{TYPE_LABELS[field.type] ?? field.type}</span>
            </li>
          ))}
        </ul>
        {conversion.report.notes.length > 0 && (
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[var(--color-text-secondary)]" aria-label="Notes">
            {conversion.report.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
