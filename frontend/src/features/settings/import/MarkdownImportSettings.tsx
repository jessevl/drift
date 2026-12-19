/**
 * @file MarkdownImportSettings.tsx
 * @description Settings › Import: three steps (Frameer's Steps): pick Markdown files or a whole folder, see what will be created, and import it into the Pages folder as pages and folders. A whole workspace from the previous app is imported on the server instead (see the import guide in docs/guides).
 * Based on planneer@a73f6b2:frontend/src/lib/dataImport.ts (pickNotesFile, pickNotesFolder)
 * Used by: the settings page.
 */
import { useMemo, useState, type ChangeEvent } from 'react';
import { Step, Steps, toastError, toastSuccess, type StepState } from '@frameer/components';
import { LineIcon } from '@frameer/icons/LineIcon';
import { GroupTitle, ROW_BUTTON, SAVE_BUTTON } from '@frameer/settings';
import { useItemsStore } from '@/stores/itemsStore';
import { planMarkdownImport, type ImportFile } from './markdown';
import { runImport, type ImportOutcome } from './runImport';

/** The files a picker returned, with their text. A folder pick keeps the paths below the picked folder's parent. */
async function readFiles(list: FileList): Promise<ImportFile[]> {
  const files = await Promise.all(Array.from(list).map(async (file) => ({ path: file.webkitRelativePath || file.name, text: await file.text() })));
  return files;
}

export function MarkdownImportSettings() {
  const pagesFolder = useItemsStore((s) => Object.values(s.byId).find((item) => item.system === 'pages' && !item.deleted));
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const plan = useMemo(() => planMarkdownImport(files), [files]);
  const total = plan.pages + plan.folders;
  const busy = progress !== null;
  const chooseState: StepState = files.length === 0 && !outcome ? 'current' : 'done';
  const reviewState: StepState = files.length > 0 ? 'current' : outcome ? 'done' : 'todo';

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files;
    if (!list || list.length === 0) return;
    try {
      setFiles(await readFiles(list));
      setOutcome(null);
    } catch {
      toastError('Could not read the files');
    }
    event.target.value = '';
  };

  const start = async () => {
    if (!pagesFolder || total === 0 || busy) return;
    const { createItem, addSubpage, updateItem } = useItemsStore.getState();
    setProgress(0);
    try {
      const result = await runImport(plan, pagesFolder.id, { createItem, addSubpage, updateItem }, setProgress);
      setOutcome(result);
      setFiles([]);
      if (result.failed.length === 0) toastSuccess(`Imported ${result.created} ${result.created === 1 ? 'item' : 'items'}`);
      else toastError(`${result.failed.length} could not be imported`);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="markdown-import">
      <GroupTitle>Import Markdown</GroupTitle>
      <p className="px-1 text-[13px] text-[var(--ink-2)]">
        Pick Markdown files, or a folder of them. Folders stay folders; a folder with a README.md or index.md becomes a page that holds the rest as subpages. Everything goes into your Pages folder.
      </p>

      <Steps label="Import Markdown">
        <Step state={chooseState} title="Choose what to import">
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex">
            <input type="file" multiple accept=".md,.markdown,.txt" className="sr-only peer" onChange={(e) => void pick(e)} disabled={busy} />
            <span className={`${ROW_BUTTON} cursor-pointer gap-2 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--focus-ring)] peer-disabled:opacity-50`}>
              <LineIcon name="file" size={16} inherit /> Choose Markdown files
            </span>
          </label>
          <label className="inline-flex">
            <input
              type="file"
              className="sr-only peer"
              ref={(node) => node?.setAttribute('webkitdirectory', '')}
              onChange={(e) => void pick(e)}
              disabled={busy}
            />
            <span className={`${ROW_BUTTON} cursor-pointer gap-2 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--focus-ring)] peer-disabled:opacity-50`}>
              <LineIcon name="folderup" size={16} inherit /> Choose a folder
            </span>
          </label>
        </div>
        </Step>
        <Step state={reviewState} title="Check what will be created">
          {files.length > 0 ? (
            <div className="rounded-2xl bg-[var(--paper)] px-3.5 py-3 shadow-[0_0_0_1px_var(--line)]">
              <div className="space-y-3">
                <p className="text-sm text-[var(--ink)]" role="status">
                  {total === 0
                    ? 'No Markdown files found.'
                    : `${plan.pages} ${plan.pages === 1 ? 'page' : 'pages'}${plan.folders > 0 ? ` and ${plan.folders} ${plan.folders === 1 ? 'folder' : 'folders'}` : ''} will be created.`}
                </p>
                {plan.skipped.length > 0 ? (
                  <p className="text-xs text-[var(--ink-2)]">
                    {plan.skipped.length} {plan.skipped.length === 1 ? 'file is' : 'files are'} not Markdown and will be left out.
                  </p>
                ) : null}
                <div className="flex justify-end">
                  <button type="button" className={SAVE_BUTTON} onClick={() => void start()} disabled={busy || total === 0 || !pagesFolder}>
                    {busy ? `Importing… ${progress}` : 'Import'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </Step>
        <Step state={outcome ? 'current' : 'todo'} title="Done">
          {outcome ? (
            <div role="status" className="space-y-2 text-sm text-[var(--ink)]">
              <p>
                Created {outcome.created} {outcome.created === 1 ? 'item' : 'items'}.
              </p>
              {outcome.failed.length > 0 ? (
                <ul className="list-disc pl-5 text-[var(--ink-2)]">
                  {outcome.failed.map((failure) => (
                    <li key={`${failure.name}-${failure.reason}`}>
                      {failure.name}: {failure.reason}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Step>
      </Steps>
    </div>
  );
}
