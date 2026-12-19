/**
 * @file ImportReport.tsx
 * @description The last step of the import wizard: what the import did (rows added, records updated or unchanged, empty rows skipped, repeated keys), the cells that did not fit (their text is kept beside the empty cell), and the notes of the reader (formulas imported as values, hidden rows).
 * Used by: the import wizard.
 */
import type { ImportOutcome } from './runImport';

interface Props {
  outcome: ImportOutcome;
  notes: string[];
  undone: boolean;
  /** Relation cells a linked import wrote, and its bases. */
  linked?: { bases: number; cells: number };
}

export function ImportReport({ outcome, notes, undone, linked }: Props) {
  const issues = outcome.issueCount + outcome.dropped + outcome.serverErrors.length;
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="import-done">
      <p role="status" className="font-medium text-[var(--ink)]">
        {undone
          ? 'Import undone. The rows are in the base trash.'
          : `Imported ${outcome.imported.toLocaleString()} ${outcome.imported === 1 ? 'row' : 'rows'}${outcome.updated + outcome.unchanged > 0 ? `, updated ${outcome.updated.toLocaleString()}, ${outcome.unchanged.toLocaleString()} unchanged` : ''}${linked ? ` into ${linked.bases} bases, with ${linked.cells.toLocaleString()} links` : ''}.`}
      </p>
      {outcome.blankRows > 0 ? <p className="text-[var(--ink-2)]">{outcome.blankRows.toLocaleString()} empty rows were skipped.</p> : null}
      {outcome.duplicates > 0 ? <p className="text-[var(--ink-2)]">{outcome.duplicates.toLocaleString()} rows repeated a key of the file; the last of each was kept.</p> : null}
      {notes.length > 0 ? (
        <ul className="list-disc pl-5 text-xs text-[var(--ink-2)]">
          {notes.slice(0, 8).map((n) => <li key={n}>{n}</li>)}
        </ul>
      ) : null}
      {issues > 0 ? (
        <>
          <p className="text-[var(--ink-2)]">{outcome.issueCount.toLocaleString()} cells did not fit their field: they are empty, with their text kept beside them.</p>
          <ul className="max-h-32 list-disc overflow-auto pl-5 text-xs text-[var(--ink-2)]">
            {outcome.issues.slice(0, 8).map((i, n) => <li key={n}>Row {i.row}, {i.column}: {i.message}</li>)}
            {outcome.serverErrors.slice(0, 4).map((m, n) => <li key={`s${n}`}>{m}</li>)}
          </ul>
        </>
      ) : null}
    </div>
  );
}
