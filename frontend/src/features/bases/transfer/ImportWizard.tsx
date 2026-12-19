/**
 * @file ImportWizard.tsx
 * @description The import wizard: choose a file (CSV, TSV, JSON, XLSX, XLS, ODS; from this device or the Drive) or paste rows, check how it is read (sheet or Excel Table, encoding, delimiter, header row, merged cells, first 20 rows), map columns to fields with detected types (or translated formulas), add the rows or update the records that match on a field (with a dry run), run with progress, then see the report with "Download report" and "Undo import". It imports into an existing base, makes a new one, or makes linked bases from several sheets.
 * Used by: the base view's Import button, the Bases landing, and "Turn into a base…" on a Drive file.
 *
 * The file is read and planned in a worker (useImportFile, importClient); the main thread holds the preview and one chunk
 * of rows at a time, which runImport sends in batches of 2,000.
 */
import { useEffect, useRef, useState } from 'react';
import { Button, Modal, ModalFooter, toastError } from '@frameer/components';
import { fetchItemBytes } from '@/api/downloadApi';
import { emptyBaseDoc, type BaseDoc } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { MappingStep, UpdateChoice } from './MappingStep';
import { ImportReport } from './ImportReport';
import { LinksStep } from './LinksStep';
import { ReviewStep } from './ReviewStep';
import { SourceStep } from './SourceStep';
import { issuesCsv, matchField, type ColumnTarget } from './convert';
import { runLinkedImport } from './linkedImport';
import type { LinkProposal } from './linked';
import { previewUpsert, runImport, undoWholeImport, type ImportOutcome, type UpsertPreview } from './runImport';
import { saveFile } from './saveFile';
import type { ReadResult } from './session';
import { readOptions, useImportFile } from './useImportFile';
import { columnOf, initialTargets, keyFields, kindOf, rowsSentence } from './wizardModel';

type Step = 'source' | 'review' | 'map' | 'links' | 'running' | 'done';

export interface ImportTarget {
  /** Import into this base, or make a new one in `parent` when absent. */
  baseId?: string;
  parent?: string;
}

interface Props {
  target: ImportTarget;
  onClose: () => void;
  /** Called with the base once the rows are in (a new base opens). */
  onImported?: (baseId: string) => void;
  /** A file to start with (from the Drive's "Turn into a base…"). */
  initialFile?: { name: string; bytes: ArrayBuffer; sheet?: string };
}

interface Done {
  outcome: ImportOutcome;
  baseId: string;
  notes: string[];
  undone: boolean;
  linked?: { folderId: string; bases: number; cells: number };
}

/** On a retry into the base a failed attempt made, columns go to the fields that attempt already added. */
function retarget(doc: BaseDoc, targets: ColumnTarget[]): ColumnTarget[] {
  return targets.map((t) => {
    if (t.kind !== 'new') return t;
    const same = matchField(doc, t.name) ?? Object.values(doc.fields).find((f) => !f.deleted && f.type === t.type && f.name === t.name);
    if (!same) return t;
    return same.type === 'formula' ? { kind: 'skip' } : { kind: 'field', fieldId: same.id };
  });
}

export function ImportWizard({ target, onClose, onImported, initialFile }: Props) {
  const intoNew = !target.baseId;
  const existing = useBaseDocStore((s) => (target.baseId ? s.docs[target.baseId] : undefined));
  const [freshDoc] = useState(() => emptyBaseDoc());
  const createdBase = useRef<string | null>(null);
  const createdDoc = useBaseDocStore((s) => (createdBase.current ? s.docs[createdBase.current] : undefined));
  const doc = intoNew ? freshDoc : existing;
  const itemWorkspace = useItemsStore((s) => (target.baseId ? s.byId[target.baseId]?.workspace : undefined));
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const workspace = itemWorkspace ?? currentWorkspace;

  const reader = useImportFile();
  const { file, settings, result, client } = reader;
  const [step, setStep] = useState<Step>('source');
  const [targets, setTargets] = useState<ColumnTarget[]>([]);
  const [upsertKey, setUpsertKey] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState<{ preview: UpsertPreview | null; checking: boolean; duplicates: { count: number; examples: string[] } | null }>({ preview: null, checking: false, duplicates: null });
  const [linkedSheets, setLinkedSheets] = useState<string[] | null>(null);
  const [linked, setLinked] = useState<{ sheets: { sheet: string; read: ReadResult }[]; links: LinkProposal[]; enabled: Set<string> } | null>(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({ stage: '', done: 0, total: 0 });
  const [done, setDone] = useState<Done | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (target.baseId) void useBaseDocStore.getState().ensure(target.baseId).catch(() => undefined);
  }, [target.baseId]);
  useEffect(() => () => abort.current?.abort(), []);

  const open = async (name: string, bytes: ArrayBuffer, sheet?: string) => {
    const kind = kindOf(name);
    if (!kind) return setError('Choose a CSV, TSV, JSON, XLSX, XLS or ODS file.');
    setError('');
    if (await reader.open(name, bytes, kind, sheet)) setStep('review');
  };
  const started = useRef(false);
  useEffect(() => {
    if (initialFile && !started.current) {
      started.current = true;
      void open(initialFile.name, initialFile.bytes, initialFile.sheet);
    }
  });

  const fromDrive = async (item: { id: string; name: string }) => {
    try {
      await open(item.name, await fetchItemBytes(item.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The file could not be read.');
    }
  };

  const toNext = async () => {
    if (!doc || !client) return;
    if (linkedSheets && linkedSheets.length > 1) {
      setProgress({ stage: 'Reading the sheets', done: 0, total: linkedSheets.length });
      const sheets: { sheet: string; read: ReadResult }[] = [];
      for (const sheet of linkedSheets) {
        sheets.push({ sheet, read: await client.call('read', [readOptions({ ...settings, sheet, headerRow: undefined, table: undefined }, false)]) });
        setProgress({ stage: 'Reading the sheets', done: sheets.length, total: linkedSheets.length });
      }
      const links = await client.call('links', [linkedSheets]);
      setLinked({ sheets, links, enabled: new Set(links.map((l) => l.id)) });
      return setStep('links');
    }
    if (!result) return;
    setTargets(initialTargets(doc, result.columns, intoNew));
    setUpsertKey(null);
    setDryRun({ preview: null, checking: false, duplicates: null });
    setStep('map');
  };

  const plan = async (planDoc: BaseDoc, planTargets: ColumnTarget[]) => {
    if (!client) throw new Error('Open a file first');
    return client.call('plan', [settings.sheet, planDoc, planTargets]);
  };

  const check = async () => {
    if (!doc || !target.baseId || !upsertKey || !client) return;
    setDryRun((d) => ({ ...d, checking: true }));
    try {
      await plan(doc, targets);
      const col = columnOf(targets, upsertKey);
      const [preview, duplicates] = await Promise.all([previewUpsert(target.baseId, client, settings.sheet, upsertKey), col >= 0 ? client.call('duplicates', [settings.sheet, col]) : Promise.resolve(null)]);
      setDryRun({ preview, checking: false, duplicates });
    } catch (e) {
      setDryRun((d) => ({ ...d, checking: false }));
      toastError(e instanceof Error ? e.message : 'Could not check the update');
    }
  };

  const run = async () => {
    if (!doc || !workspace || !client || !file) return setError('Open a workspace before importing.');
    setError('');
    abort.current = new AbortController();
    const signal = abort.current.signal;
    const onProgress = (stage: string, d: number, total: number) => setProgress({ stage, done: d, total });
    try {
      if (linked) {
        setStep('running');
        const folderName = file.name.replace(/\.[^.]+$/, '') || 'Imported';
        const res = await runLinkedImport({ client, workspace, parent: target.parent ?? '', folderName, sheets: linked.sheets, links: linked.links.filter((l) => linked.enabled.has(l.id)), onProgress, signal });
        const outcome = res.bases.reduce<ImportOutcome>((sum, b) => ({ ...sum, imported: sum.imported + b.outcome.imported, issueCount: sum.issueCount + b.outcome.issueCount, issues: [...sum.issues, ...b.outcome.issues].slice(0, 5000), blankRows: sum.blankRows + b.outcome.blankRows, dropped: sum.dropped + b.outcome.dropped, serverErrors: [...sum.serverErrors, ...b.outcome.serverErrors] }), { batch: '', imported: 0, updated: 0, unchanged: 0, duplicates: 0, dropped: 0, serverErrors: [], issues: [], issueCount: 0, blankRows: 0, ids: new Map() });
        setDone({ outcome, baseId: res.bases[0]?.baseId ?? '', notes: linked.sheets.flatMap((s) => s.read.notes.map((n) => `${s.sheet}: ${n}`)), undone: false, linked: { folderId: res.folderId, bases: res.bases.length, cells: res.linked } });
        return setStep('done');
      }
      if (!result) return;
      // A new base names its primary field after the first column, which always lands there.
      const header = result.headers[0]?.trim();
      const primary = doc.fields[doc.primaryField];
      const named = intoNew && header && primary ? { ...doc, fields: { ...doc.fields, [doc.primaryField]: { ...primary, name: header } } } : doc;
      const retry = intoNew && createdBase.current !== null && createdDoc !== undefined;
      const schema = await plan(retry && createdDoc ? createdDoc : named, retry && createdDoc ? retarget(createdDoc, targets) : targets);
      setStep('running');
      setProgress({ stage: 'Importing', done: 0, total: result.rows + result.blankRows });
      let baseId = target.baseId ?? createdBase.current ?? '';
      if (intoNew && !createdBase.current) {
        const name = file.name.replace(/\.[^.]+$/, '') || 'Imported';
        const created = await useItemsStore.getState().createItem({ type: 'base', name, parent: target.parent ?? '', doc: schema.doc });
        baseId = created.id;
        createdBase.current = created.id;
        await useBaseDocStore.getState().ensure(baseId);
      }
      // A retry fills the base the first attempt made; its added fields are merged like an import into an existing base.
      const outcome = await runImport(baseId, workspace, { client, sheet: settings.sheet, schema, name: file.name, createdBase: intoNew && !retry, upsertKey: intoNew ? undefined : (upsertKey ?? undefined), signal, onProgress: (d, total) => onProgress('Importing', d, total) });
      setDone({ outcome, baseId, notes: [...result.notes, ...schema.notes], undone: false });
      setStep('done');
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'The import failed');
      setError(e instanceof Error ? e.message : 'The import failed');
      setStep(linked ? 'links' : 'map');
    }
  };

  const undo = async () => {
    if (!done) return;
    try {
      if (done.linked) await useItemsStore.getState().trashItem(done.linked.folderId);
      else await undoWholeImport(done.baseId, done.outcome.batch);
      setDone({ ...done, undone: true });
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Could not undo the import');
    }
  };

  const report = () => {
    if (!done) return;
    const extra = done.outcome.serverErrors.map((m) => `,,"${m.replace(/"/g, '""')}"`).join('\n');
    saveFile('import-report.csv', issuesCsv(done.outcome.issues, done.notes) + (extra ? `${extra}\n` : ''), 'text/csv;charset=utf-8');
  };

  const finish = () => {
    if (done && !done.undone && intoNew && !done.linked) onImported?.(done.baseId);
    onClose();
  };

  let body: React.ReactNode = null;
  let footer: React.ReactNode = <ModalFooter onCancel={onClose} />;
  if (step === 'source') {
    body = <SourceStep onFile={(f) => void (f ? f.arrayBuffer().then((b) => open(f.name, b)) : undefined)} onPaste={(text) => (text.trim() === '' ? setError('Paste some rows first.') : void open('Pasted rows.tsv', new TextEncoder().encode(text).buffer as ArrayBuffer))} onDriveFile={(item) => void fromDrive(item)} />;
  } else if (step === 'review' && file) {
    const many = linkedSheets !== null && linkedSheets.length > 1;
    body = <ReviewStep file={file} settings={settings} onChange={reader.change} result={result} progress={reader.progress ?? (many && progress.total > 0 ? progress : null)} problem={reader.problem} linkedSheets={linkedSheets} onLinkedSheets={intoNew && file.kind === 'xlsx' ? setLinkedSheets : undefined} />;
    footer = (
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={() => { reader.reset(); setLinkedSheets(null); setStep('source'); }}>Back</Button>
        <Button type="button" onClick={() => void toNext().catch((e: unknown) => setError(e instanceof Error ? e.message : 'The sheets could not be read'))} disabled={!doc || (many ? false : !reader.ready || !result || result.headers.length === 0)}>Next</Button>
      </ModalFooter>
    );
  } else if (step === 'links' && linked) {
    body = <LinksStep sheets={linked.sheets} links={linked.links} enabled={linked.enabled} onToggle={(id, on) => setLinked({ ...linked, enabled: new Set(on ? [...linked.enabled, id] : [...linked.enabled].filter((x) => x !== id)) })} />;
    footer = (
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={() => setStep('review')}>Back</Button>
        <Button type="button" data-testid="import-run" onClick={() => void run()}>Import</Button>
      </ModalFooter>
    );
  } else if (step === 'map' && doc && result) {
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-[var(--ink-2)]">{upsertKey ? 'Rows that match a record update it; the others are added.' : rowsSentence(result.rows, intoNew, result.quick)} Cells that do not fit their field are left empty with their text kept beside them, and listed in a report.</p>
        {!intoNew ? <UpdateChoice keys={keyFields(doc, targets)} upsertKey={upsertKey} onKey={(k) => { setUpsertKey(k); setDryRun({ preview: null, checking: false, duplicates: null }); }} preview={dryRun.preview} checking={dryRun.checking} onCheck={() => void check()} duplicates={dryRun.duplicates} /> : null}
        <MappingStep doc={doc} columns={result.columns} targets={targets} onChange={(col, t) => { setTargets((prev) => prev.map((p, i) => (i === col ? t : p))); setDryRun({ preview: null, checking: false, duplicates: null }); }} />
        {error ? <p role="alert" className="text-sm text-[var(--ink)]">{error}</p> : null}
      </div>
    );
    footer = (
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={() => setStep('review')}>Back</Button>
        <Button type="button" data-testid="import-run" onClick={() => void run()} disabled={result.rows === 0 || targets.every((t) => t.kind === 'skip')}>{upsertKey ? 'Update' : 'Import'}</Button>
      </ModalFooter>
    );
  } else if (step === 'running') {
    body = (
      <div className="flex flex-col gap-2 py-4" data-testid="import-progress">
        <progress className="w-full" max={progress.total || 1} value={progress.done} aria-label="Import progress" />
        <p className="text-sm text-[var(--ink-2)]" role="status">{progress.stage ? `${progress.stage}: ` : ''}{progress.done.toLocaleString()} of {progress.total.toLocaleString()} rows</p>
      </div>
    );
    footer = (
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={() => abort.current?.abort()}>Stop</Button>
      </ModalFooter>
    );
  } else if (step === 'done' && done) {
    body = <ImportReport outcome={done.outcome} notes={done.notes} undone={done.undone} linked={done.linked ? { bases: done.linked.bases, cells: done.linked.cells } : undefined} />;
    const issues = done.outcome.issueCount + done.outcome.dropped + done.outcome.serverErrors.length + done.notes.length;
    footer = (
      <ModalFooter>
        {issues > 0 ? <Button type="button" variant="ghost" onClick={report}>Download report</Button> : null}
        {!done.undone ? <Button type="button" variant="secondary" data-testid="import-undo" onClick={() => void undo()}>Undo import</Button> : null}
        <Button type="button" data-testid="import-finish" onClick={finish}>{intoNew && !done.undone && !done.linked ? 'Open base' : 'Done'}</Button>
      </ModalFooter>
    );
  }

  return (
    <Modal isOpen onClose={step === 'running' ? () => undefined : onClose} title={intoNew ? 'Import into a new base' : 'Import rows'} size="3xl" mobileFullScreen={false} footer={footer}>
      {error && step !== 'map' ? <p role="alert" className="mb-2 text-sm text-[var(--ink)]">{error}</p> : null}
      {body}
    </Modal>
  );
}
