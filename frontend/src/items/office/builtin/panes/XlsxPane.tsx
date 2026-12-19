/**
 * @file XlsxPane.tsx
 * @description The BetterOffice spreadsheet editor in Drift's stage. The grid is a canvas; the engine runs in a worker. The editor's own formatting rail is off: Drift's tool row (XlsxTools), portalled into the slot under the docked bar, drives its command store instead. The formula bar stays in the editor.
 *
 * Row and column headers are on (their menus insert, delete and freeze rows and columns), so is the fill handle; Drift's data plugin adds sort and fill down/right (a Data group beside the formula bar, Ctrl/Cmd+D and +R) and a visible "+" before the sheet tabs that adds a sheet after the current one. Fonts the bundle lacks are never fetched from a font CDN.
 *
 * The tool row reads the command store through settledCommands (the editor flips some states for one step on every cell move, which made Undo and Redo blink), and the pane tells the stage when a cell entry is open, so neither the autosave nor the status line's read writes a half-typed entry (a formula became the text "'=SUM(").
 *
 * Loaded on demand with the rest of the built-in editor; none of it is in the entry chunk.
 * Used by: BuiltinOfficeEditor.
 */
import { XlsxEditor } from '@betteroffice/xlsx-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toastError } from '@frameer/components';
import { Plus } from '@/items/icons/lucide';
import { selfHostFonts } from '../fonts';
import { createDataPlugin, DATA_PLUGIN_GRANT, DATA_PLUGIN_ID } from '../xlsx/dataPlugin';
import { DataToolbar } from '../xlsx/DataToolbar';
import { settledCommands } from '../xlsx/settledCommands';
import { XlsxTools } from '../tools/XlsxTools';
import { XlsxSheetBar } from '../tools/XlsxSheetBar';
import { XlsxContextMenu } from '../tools/XlsxContextMenu';
import { createToolsPlugin, TOOLS_PLUGIN_GRANT, TOOLS_PLUGIN_ID } from '../tools/xlsxToolsPlugin';
import type { PaneProps } from './paneTypes';
import './XlsxPane.css';
import { XLSX_DOM, type XlsxStore } from '../boContract';

selfHostFonts();

const GRANTS = { [DATA_PLUGIN_ID]: DATA_PLUGIN_GRANT, [TOOLS_PLUGIN_ID]: TOOLS_PLUGIN_GRANT };
/** Excel's fill keys; the plugin's own chords are not bound in 0.6.1, the host map is. */
const SHORTCUTS = { [`plugin:${DATA_PLUGIN_ID}/fillDown`]: 'Mod+D', [`plugin:${DATA_PLUGIN_ID}/fillRight`]: 'Mod+R' } as const;

/** Resolves once `ready()` holds, re-checked on every command-state change; false after `ms`. */
function whenState(commands: XlsxStore, ready: () => boolean, ms = 2000): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const stop = commands.subscribe(() => {
      if (!ready()) return;
      done(true);
    });
    const timer = window.setTimeout(() => done(false), ms);
    function done(ok: boolean) {
      stop();
      window.clearTimeout(timer);
      resolve(ok);
    }
  });
}

/**
 * Adds a sheet after the one in view. The editor inserts the new sheet before the active one and opens it; once the
 * command states have caught up with the insert, one step right puts it after the sheet that was in view.
 */
async function addSheetAfter(commands: XlsxStore): Promise<void> {
  const inserted = await commands.execute('insertSheet', null);
  if (!inserted.ok) return;
  if (await whenState(commands, () => commands.getState('moveSheet', { direction: 'right' }).enabled)) await commands.execute('moveSheet', { direction: 'right' });
}

/** Whether a cell entry is open in the spreadsheet (one is open at a time): the cell editor is up, or the formula bar has the caret. */
function entering(): boolean {
  return document.querySelector(`.drift-xlsx ${XLSX_DOM.cellEditor}`) !== null || document.activeElement?.matches(`.drift-xlsx ${XLSX_DOM.formulaInput}`) === true;
}

export function XlsxPane({ bytes, fileName, readOnly, slots, onReady, onChange, onSaveRequest, onError, onStatus }: PaneProps) {
  const source = useMemo(() => bytes.slice(), [bytes]);
  // The stage's status callback is stable: a new plugin list would restart the editor's plugins.
  const plugins = useMemo(() => [createDataPlugin((message) => toastError(message), onStatus, entering), createToolsPlugin()], [onStatus]);
  const commands = useRef<XlsxStore | null>(null);
  const [store, setStore] = useState<XlsxStore | null>(null);
  const focusRef = useRef<() => void>(() => undefined);
  const refocus = useCallback(() => focusRef.current(), []);
  return (
    <div className="drift-xlsx relative h-full" data-readonly={readOnly || undefined}>
      <XlsxEditor
        file={source}
        fileName={fileName}
        readOnly={readOnly}
        remoteFonts="off"
        showSheetHeaders
        fillHandle={!readOnly}
        plugins={plugins}
        pluginGrants={GRANTS}
        shortcuts={SHORTCUTS}
        toolbar={readOnly ? undefined : <DataToolbar />}
        downloadOnSave={false}
        onSaveRequest={() => {
          onSaveRequest();
          return false;
        }}
        onDocumentChange={(change) => onChange(change.version)}
        onError={onError}
        onReady={(api) => {
          commands.current = api.commands;
          // The tool row hears of states once they settle: the editor reports some for one step on every cell move.
          setStore(settledCommands(api.commands));
          focusRef.current = () => api.focus();
          onReady({
            save: async () => {
              const version = await api.version();
              return { bytes: await api.save(), version };
            },
            entering,
          });
        }}
      />
      {slots.tools && !readOnly ? createPortal(<XlsxTools store={store} refocus={refocus} />, slots.tools) : null}
      {readOnly ? null : <XlsxSheetBar store={store} onAdd={() => commands.current && void addSheetAfter(commands.current)} />}
      {readOnly ? null : <XlsxContextMenu store={store} />}
      {readOnly ? null : (
        <button
          type="button"
          aria-label="Add sheet"
          title="Add sheet"
          data-testid="xlsx-add-sheet"
          onClick={() => commands.current && void addSheetAfter(commands.current)}
          className="drift-xlsx-add-sheet absolute bottom-[5px] left-[38px] flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] outline-none hover:bg-[var(--paper-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
