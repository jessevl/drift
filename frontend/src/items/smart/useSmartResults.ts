/**
 * @file useSmartResults.ts
 * @description The live results of a smart folder or a draft: the first page, more pages on demand, and revalidation. A stored folder is asked about by id; a draft (the builder, a built-in) by its document, after a 300 ms pause in typing. The server answers 304 while nothing changed, so revalidating is free: it runs 500 ms after an item or task event in the workspace and when the window gets focus again. No polling timer.
 * Used by: the editor's preview, the saved view, the embed and the places.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { evaluateSmart, type SmartPage, type SmartQuestion, type SmartRecord, type SmartRow } from '@/api/smartApi';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { syncEngine } from '@/sync/engine';

export const DRAFT_DEBOUNCE_MS = 300;
export const REVALIDATE_DEBOUNCE_MS = 500;
const PAGE_SIZE = 50;

/** The last answer for each question, so a server-only folder can show it while the server cannot be reached. */
const lastAnswers = new Map<string, { page: SmartPage; at: Date }>();

export interface SmartResults {
  /** When the rows shown are from, while they are the last answer kept because the server could not be reached; null when live. */
  offlineAsOf: Date | null;
  rows: SmartRow[];
  /** The records of a records smart folder (one page, no more pages). */
  records: SmartRecord[];
  /** Capped count of all matches; null until the first page arrived. */
  total: number | null;
  capped: boolean;
  plan: SmartPage['plan'] | null;
  partial: boolean;
  loading: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

/** Follows the question: `null` asks nothing. A question with a `doc` is a draft and waits for typing to pause. */
export function useSmartResults(question: SmartQuestion | null): SmartResults {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const key = question ? JSON.stringify(question) : '';
  const [state, setState] = useState<{ offlineAsOf: Date | null; rows: SmartRow[]; records: SmartRecord[]; total: number | null; capped: boolean; plan: SmartPage['plan'] | null; partial: boolean; cursor: string; loading: boolean; error: string | null }>({
    offlineAsOf: null,
    rows: [],
    records: [],
    total: null,
    capped: false,
    plan: null,
    partial: false,
    cursor: '',
    loading: false,
    error: null,
  });
  const etag = useRef('');
  const generation = useRef(0);
  const questionRef = useRef(question);
  useEffect(() => {
    questionRef.current = question;
  });

  const loadFirst = useCallback(
    async (revalidate: boolean) => {
      const asked = questionRef.current;
      if (!workspace || !asked) return;
      const mine = ++generation.current;
      if (!revalidate) {
        etag.current = '';
        setState((s) => ({ ...s, loading: true, error: null }));
      }
      try {
        const response = await evaluateSmart(workspace, asked, { limit: PAGE_SIZE, ...(revalidate && etag.current ? { etag: etag.current } : {}) });
        if (mine !== generation.current) return;
        if (response.notModified) {
          setState((s) => ({ ...s, loading: false }));
          return;
        }
        etag.current = response.etag;
        const { page } = response;
        lastAnswers.set(key, { page, at: new Date() });
        setState({ offlineAsOf: null, rows: page.rows, records: page.records, total: page.total, capped: page.totalCapped, plan: page.plan, partial: page.partial, cursor: page.nextCursor, loading: false, error: null });
      } catch (error) {
        if (mine !== generation.current) return;
        const kept = lastAnswers.get(key);
        if (kept && typeof navigator !== 'undefined' && !navigator.onLine) {
          const { page } = kept;
          setState({ offlineAsOf: kept.at, rows: page.rows, records: page.records, total: page.total, capped: page.totalCapped, plan: page.plan, partial: page.partial, cursor: '', loading: false, error: null });
          return;
        }
        setState((s) => ({ ...s, loading: false, error: error instanceof Error ? error.message : 'Could not load the matches' }));
      }
    },
    [workspace, key],
  );

  // A new question: drafts wait for typing to pause, stored folders load at once.
  useEffect(() => {
    if (!question || !workspace) return;
    const delay = 'doc' in question ? DRAFT_DEBOUNCE_MS : 0;
    const timer = setTimeout(() => void loadFirst(false), delay);
    const counter = generation;
    return () => {
      clearTimeout(timer);
      counter.current++;
    };
    // `key` stands for the question's content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspace, loadFirst]);

  // Live updates: events in the workspace, and coming back to the window.
  useEffect(() => {
    if (!question || !workspace) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void loadFirst(true), REVALIDATE_DEBOUNCE_MS);
    };
    const stop = syncEngine.subscribe((event) => {
      if (event.type === 'items-changed') schedule();
    });
    window.addEventListener('focus', schedule);
    return () => {
      clearTimeout(timer);
      stop();
      window.removeEventListener('focus', schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspace, loadFirst]);

  const loadMore = useCallback(() => {
    const asked = questionRef.current;
    const cursor = state.cursor;
    if (!workspace || !asked || !cursor || state.loading) return;
    const mine = generation.current;
    setState((s) => ({ ...s, loading: true }));
    evaluateSmart(workspace, asked, { cursor, limit: PAGE_SIZE })
      .then((response) => {
        if (mine !== generation.current || response.notModified) return;
        setState((s) => ({ ...s, rows: [...s.rows, ...response.page.rows], cursor: response.page.nextCursor, loading: false, partial: s.partial || response.page.partial }));
      })
      .catch((error: unknown) => {
        if (mine === generation.current) setState((s) => ({ ...s, loading: false, error: error instanceof Error ? error.message : 'Could not load more' }));
      });
  }, [workspace, state.cursor, state.loading]);

  const reload = useCallback(() => void loadFirst(false), [loadFirst]);

  return { offlineAsOf: state.offlineAsOf, rows: state.rows, records: state.records, total: state.total, capped: state.capped, plan: state.plan, partial: state.partial, loading: state.loading, error: state.error, hasMore: state.cursor !== '', loadMore, reload };
}
