/**
 * @file useImportFile.ts
 * @description The wizard's hold on the file being imported: opens it in the import worker (sheet names only for a workbook), reads the chosen sheet with the chosen settings (a quick look at its first rows, then the whole sheet), and reports progress and problems. Every settings change reads again; an answer that a newer read overtook is dropped.
 * Used by: the import wizard.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createImportClient, type ImportClient } from './importClient';
import type { OpenResult, ReadOptions, ReadResult, SourceKind } from './session';
import type { Delimiter, Encoding } from './tabular';

export interface OpenFile {
  name: string;
  kind: SourceKind;
  opened: OpenResult;
}

export interface ReadSettings {
  sheet: string;
  encoding: Encoding;
  delimiter: Delimiter;
  hasHeader: boolean;
  /** The grid row of the header; undefined lets the reader guess. */
  headerRow?: number;
  fillMerged: boolean;
  /** An Excel Table to read instead of the whole sheet. */
  table?: string;
}

export interface ReadProgress {
  stage: string;
  done: number;
  total: number;
}

const DEFAULTS: ReadSettings = { sheet: '', encoding: 'utf-8', delimiter: ',', hasHeader: true, fillMerged: true };

/** The read options for a settings object. */
export function readOptions(settings: ReadSettings, quick: boolean): ReadOptions {
  return { sheet: settings.sheet || undefined, encoding: settings.encoding, delimiter: settings.delimiter, hasHeader: settings.hasHeader, headerRow: settings.headerRow, fillMerged: settings.fillMerged, table: settings.table, quick };
}

export function useImportFile() {
  const client = useRef<ImportClient | null>(null);
  const [current, setCurrent] = useState<ImportClient | null>(null);
  const [file, setFile] = useState<OpenFile | null>(null);
  const [settings, setSettings] = useState<ReadSettings>(DEFAULTS);
  const [result, setResult] = useState<ReadResult | null>(null);
  const [progress, setProgress] = useState<ReadProgress | null>(null);
  const [problem, setProblem] = useState('');
  const seq = useRef(0);

  useEffect(() => () => client.current?.close(), []);

  const open = useCallback(async (name: string, bytes: ArrayBuffer, kind: SourceKind, sheet?: string): Promise<boolean> => {
    client.current?.close();
    const next = createImportClient();
    client.current = next;
    setCurrent(next);
    setResult(null);
    setProblem('');
    setProgress({ stage: 'Opening the file', done: 0, total: 1 });
    try {
      next.transfer(bytes);
      const opened = await next.call('open', [bytes, kind]);
      setSettings({ ...DEFAULTS, sheet: (sheet && opened.sheets.includes(sheet) ? sheet : opened.sheets[0]) ?? '', encoding: opened.encoding, delimiter: opened.delimiter });
      setFile({ name, kind, opened });
      return true;
    } catch {
      setProgress(null);
      setProblem(kind === 'xlsx' ? 'This workbook could not be opened.' : 'This file could not be read.');
      return false;
    }
  }, []);

  useEffect(() => {
    if (!file || !current) return;
    const mine = ++seq.current;
    const onProgress = (stage: string, done: number, total: number) => {
      if (seq.current === mine) setProgress({ stage, done, total });
    };
    void (async () => {
      try {
        if (file.kind === 'xlsx') {
          const quick = await current.call('read', [readOptions(settings, true)], onProgress);
          if (seq.current !== mine) return;
          setResult(quick);
          setProblem('');
        }
        const full = await current.call('read', [readOptions(settings, false)], onProgress);
        if (seq.current !== mine) return;
        setResult(full);
        setProblem('');
        setProgress(null);
      } catch (error) {
        if (seq.current !== mine) return;
        setProgress(null);
        setProblem(error instanceof Error ? error.message : 'This file could not be read.');
      }
    })();
  }, [file, settings, current]);

  /** Changes settings; a new sheet or header choice lets the reader guess the header row again. */
  const change = useCallback((patch: Partial<ReadSettings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      if ((patch.sheet !== undefined && patch.sheet !== s.sheet) || patch.hasHeader !== undefined || patch.table !== undefined) {
        if (patch.headerRow === undefined) delete next.headerRow;
      }
      if (patch.sheet !== undefined && patch.sheet !== s.sheet) delete next.table;
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    client.current?.close();
    client.current = null;
    setCurrent(null);
    seq.current += 1;
    setFile(null);
    setResult(null);
    setProgress(null);
    setProblem('');
  }, []);

  return { client: current, file, settings, change, result, progress, problem, setProblem, open, reset, ready: result !== null && !result.quick };
}
