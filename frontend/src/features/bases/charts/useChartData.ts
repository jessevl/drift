/**
 * @file useChartData.ts
 * @description Fetches the groups of a chart (or the points of a scatter, or the two periods of a number chart that compares) from `POST /api/bases/{id}/aggregate`. The request is rebuilt only when something that changes the data changes (axis, measure, filters, search), so style edits never refetch; a newer request wins over an older one; `refreshKey` forces a refetch (row edits, the Refresh button).
 * Used by: the chart panel.
 */
import { useEffect, useMemo, useState } from 'react';
import { aggregateRows, type AggregateGroup } from '@/api/baseRowsApi';
import { activeFilter } from '@/items/bases/evaluate';
import type { BaseDoc, FilterNode } from '@/items/bases/types';
import { trendValues } from './kpi';
import { buildAggregateRequest, buildPointsRequest, comparePeriods, isComplete, withDateRange, type ChartSpec } from './chartSpec';

export interface ChartData {
  status: 'idle' | 'loading' | 'ready' | 'error';
  groups: AggregateGroup[];
  truncated: boolean;
  error: string;
  /** Scatter: `[x, y, group, size]` per row. */
  points: (string | number | null)[][];
  /** Number chart with a comparison: the value of the period before the current one (the groups are the current one). */
  previous: number | null;
  /** Number chart with a comparison: the measure over the last periods, oldest first, for the tile's sparkline. */
  trend: number[];
}

const IDLE: ChartData = {
  status: 'idle',
  groups: [],
  truncated: false,
  error: '',
  points: [],
  previous: null,
  trend: [],
};

export function useChartData(baseId: string, doc: BaseDoc, spec: ChartSpec, baseFilter: FilterNode | undefined, search: string, refreshKey: string): ChartData {
  const [data, setData] = useState<ChartData>(IDLE);
  const complete = isComplete(spec);
  const requestJson = useMemo(() => {
    const cleaned = { ...spec, filter: activeFilter(spec.filter, doc) };
    const base = baseFilter ? activeFilter(baseFilter, doc) : undefined;
    const today = new Date();
    const periods = spec.type === 'number' && spec.compare.field ? comparePeriods(today, spec.compare.period) : null;
    if (periods) {
      // The third request is the sparkline: the same measure per period, over every period the rows cover.
      const perPeriod: ChartSpec = { ...cleaned, type: 'bar', x: { ...cleaned.x, field: cleaned.compare.field, bucket: cleaned.compare.period, sort: 'asc', hidden: [] }, groupBy: { ...cleaned.groupBy, field: '' } };
      return JSON.stringify([buildAggregateRequest(withDateRange(cleaned, periods.current), base, search), buildAggregateRequest(withDateRange(cleaned, periods.previous), base, search), buildAggregateRequest(perPeriod, base, search)]);
    }
    if (spec.type === 'scatter') return JSON.stringify([buildPointsRequest(cleaned, base, search)]);
    return JSON.stringify([buildAggregateRequest(cleaned, base, search)]);
    // `doc` only matters through the filters it cleans; the spec parts that do not change the data are not in the request.
  }, [spec, doc, baseFilter, search]);

  useEffect(() => {
    if (!complete) return;
    let current = true;
    const timer = window.setTimeout(() => {
      const requests = JSON.parse(requestJson) as Parameters<typeof aggregateRows>[1][];
      Promise.all(requests.map((r) => aggregateRows(baseId, r))).then(
        ([res, before, series]) => {
          if (current && res)
            setData({
              status: 'ready',
              groups: res.groups,
              truncated: res.truncated,
              error: '',
              points: res.points ?? [],
              previous: before ? (before.groups[0]?.values[0] ?? 0) : null,
              trend: series ? trendValues(series.groups) : [],
            });
        },
        (err: unknown) => {
          if (current)
            setData({
              ...IDLE,
              status: 'error',
              error: err instanceof Error ? err.message : 'The chart could not load.',
            });
        },
      );
    }, 120);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [baseId, requestJson, complete, refreshKey]);

  return complete ? data : IDLE;
}
