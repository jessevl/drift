/**
 * @file usePivotData.ts
 * @description Fetches a pivot from `POST /api/bases/{id}/pivot`. The request is rebuilt only when something that changes the data changes (rows, columns, values, limits, totals, filters, search), so display options (heat, collapsed groups) never refetch; a newer request wins over an older one; `refreshKey` forces a refetch (row edits).
 * Used by: the pivot view and the dashboard's pivot block.
 */
import { useEffect, useMemo, useState } from 'react';
import { pivotRows, type PivotRequest, type PivotResult } from '@/api/baseRowsApi';
import { activeFilter } from '@/items/bases/evaluate';
import type { BaseDoc, FilterNode } from '@/items/bases/types';
import { buildPivotRequest, isPivotComplete, type PivotSpec } from './pivotSpec';

export interface PivotData {
  status: 'idle' | 'loading' | 'ready' | 'error';
  result: PivotResult | null;
  error: string;
}

const IDLE: PivotData = { status: 'idle', result: null, error: '' };

export function usePivotData(baseId: string, doc: BaseDoc, spec: PivotSpec, baseFilter: FilterNode | undefined, search: string, refreshKey: string): PivotData {
  const [data, setData] = useState<PivotData>(IDLE);
  const complete = isPivotComplete(spec);
  const requestJson = useMemo(() => {
    const filter = baseFilter ? activeFilter(baseFilter, doc) : undefined;
    // Collapsed groups and heat are drawn from the same answer; they are not part of the request.
    return JSON.stringify(buildPivotRequest(doc, { ...spec, collapsed: [], heat: false }, filter, search));
  }, [spec, doc, baseFilter, search]);

  useEffect(() => {
    if (!complete) return;
    let current = true;
    const timer = window.setTimeout(() => {
      pivotRows(baseId, JSON.parse(requestJson) as PivotRequest).then(
        (result) => current && setData({ status: 'ready', result, error: '' }),
        (err: unknown) => current && setData({ ...IDLE, status: 'error', error: err instanceof Error ? err.message : 'The pivot could not load.' }),
      );
    }, 120);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [baseId, requestJson, complete, refreshKey]);

  return complete ? data : IDLE;
}
