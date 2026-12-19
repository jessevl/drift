/**
 * @file SourceStep.tsx
 * @description The first step of the import wizard: choose a file from this device (CSV, TSV, JSON, XLSX, XLS, ODS), choose one from the Drive, or paste rows from a spreadsheet.
 * Used by: the import wizard.
 */
import { lazy, Suspense, useState } from 'react';
import { Button } from '@frameer/components';

const ItemPicker = lazy(() => import('@/items/ItemPicker').then((m) => ({ default: m.ItemPicker })));

interface Props {
  onFile: (file: File | undefined) => void;
  onPaste: (text: string) => void;
  onDriveFile: (item: { id: string; name: string }) => void;
}

export function SourceStep({ onFile, onPaste, onDriveFile }: Props) {
  const [pasted, setPasted] = useState('');
  const [picking, setPicking] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <label className="flex cursor-pointer flex-col items-center gap-1 rounded-[var(--radius-list)] border border-dashed border-[var(--line-2)] px-4 py-8 text-center text-sm text-[var(--ink-2)] hover:bg-[var(--hover)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]">
        <span className="font-medium text-[var(--ink)]">Choose a file</span>
        <span>CSV, TSV, JSON, XLSX, XLS or ODS</span>
        <input type="file" data-testid="import-file" accept=".csv,.tsv,.txt,.json,.xlsx,.xls,.ods" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
      </label>
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={() => setPicking(true)}>Choose from Drive</Button>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="import-paste" className="text-xs font-medium text-[var(--ink-2)]">Or paste rows from a spreadsheet</label>
        <textarea id="import-paste" data-testid="import-paste" rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} className="w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] p-2 font-mono text-xs text-[var(--ink)] focus:border-[var(--focus-ring)] focus:outline-none" />
        <div>
          <Button type="button" variant="secondary" size="sm" onClick={() => onPaste(pasted)}>Use pasted rows</Button>
        </div>
      </div>
      {picking ? (
        <Suspense fallback={null}>
          <ItemPicker
            title="Import a file from the Drive"
            types={['file']}
            creatable={false}
            onClose={() => setPicking(false)}
            onPick={(item) => {
              setPicking(false);
              onDriveFile(item);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
