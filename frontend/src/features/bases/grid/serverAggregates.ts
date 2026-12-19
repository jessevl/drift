/**
 * @file serverAggregates.ts
 * @description Footer and group header calculations of a base read in windows (over 5,000 rows), from `POST /api/bases/{id}/aggregate` over every matching row instead of the loaded window: one request for the footer and one per group level (each level its own grouping, so averages, medians and unique counts stay exact), at most eight measures a request. A calculation the server does not answer the same way as the device (earliest and latest, list fields, a sum of a field that holds no numbers) and a group the server did not return (more than 200) stay calculated over the loaded rows.
 * Used by: the base view, for its grid.
 */
import { useEffect, useMemo, useState } from 'react';
import { aggregateRows, type AggregateMeasure, type AggregateRequest, type AggregateResult } from '@/api/baseRowsApi';
import { activeFilter } from '@/items/bases/evaluate';
import { resultTypeOf } from '@/items/bases/resultTypes';
import type { Aggregate, BaseDoc, FieldDef, ViewDef } from '@/items/bases/types';
import { getTodayISO } from '@/lib/dateUtils';
import { formatAggregate } from './aggregates';
import { deviceKey, isListField } from './windowGroups';

/** The answers of the server: texts by group id ('' for the footer), field and aggregate, and the row count of each group. */
export interface ServerAggregates {
  footer: (fieldId: string, agg: Aggregate) => string | undefined;
  group: (groupId: string, fieldId: string, agg: Aggregate) => string | undefined;
  count: (groupId: string) => number | undefined;
}

const MAX_MEASURES = 8;
const NUMBER_AGGS = new Set<Aggregate>(['sum', 'average', 'min', 'max', 'median', 'range']);
const NUMBER_TYPES = new Set(['number', 'rating', 'progress', 'autoNumber']);

/** The server measure of a footer calculation, or null when the device must calculate it (see the file header). */
export function serverMeasure(doc: BaseDoc, field: FieldDef, agg: Aggregate): AggregateMeasure | null {
  if (agg === 'none' || agg === 'earliest' || agg === 'latest') return null;
  if (agg === 'count') return { agg: 'count' };
  if (isListField(doc, field)) return null;
  if (field.type === 'checkbox') return agg === 'checked' ? { agg: 'percentChecked', field: field.id } : null;
  if (agg === 'checked') return null;
  if (NUMBER_AGGS.has(agg) && !NUMBER_TYPES.has(field.type) && resultTypeOf(doc, field) !== 'number') return null;
  return { agg, field: field.id };
}

/** One `/aggregate` request of the plan and what its measures are: `depth` -1 is the footer, 0.. the group levels. */
export interface PlannedRequest {
  depth: number;
  request: AggregateRequest;
  measures: { fieldId: string; agg: Aggregate }[];
}

/** The requests that answer a view's footer and group headers. */
export function aggregatePlan(doc: BaseDoc, view: ViewDef, search: string, today: string): PlannedRequest[] {
  const wanted: { fieldId: string; agg: Aggregate; measure: AggregateMeasure }[] = [];
  for (const vf of view.fields) {
    const field = doc.fields[vf.id];
    if (!field || field.deleted || !vf.aggregate || vf.hidden) continue;
    const measure = serverMeasure(doc, field, vf.aggregate);
    if (measure) wanted.push({ fieldId: field.id, agg: vf.aggregate, measure });
  }
  const chunks: (typeof wanted)[] = [];
  for (let i = 0; i < wanted.length; i += MAX_MEASURES) chunks.push(wanted.slice(i, i + MAX_MEASURES));
  const groups = view.groups.filter((g) => doc.fields[g.field] && !doc.fields[g.field]?.deleted);
  const base = { filter: activeFilter(view.filter, doc), ...(search.trim() ? { search: search.trim() } : {}), today };
  const out: PlannedRequest[] = [];
  for (let depth = -1; depth < groups.length; depth++) {
    const groupBy = groups.slice(0, depth + 1).map((g) => ({ field: g.field, ...(g.bucket ? { bucket: g.bucket } : {}) }));
    // A group level is asked even without footer calculations: its row counts are the headers' counts.
    const parts = chunks.length > 0 ? chunks : depth >= 0 ? [[]] : [];
    for (const part of parts) {
      const measures = part.length > 0 ? part.map((m) => m.measure) : [{ agg: 'count' }];
      out.push({ depth, request: { ...base, groupBy, measures, limit: 200 }, measures: part.map(({ fieldId, agg }) => ({ fieldId, agg })) });
    }
  }
  return out;
}

const valueKey = (groupId: string, fieldId: string, agg: Aggregate) => `${groupId}\u0000${fieldId}\u0000${agg}`;

/** Reads the answers into texts and counts. A group whose keys read as the same device key twice (an empty text and no value) is left to the device. */
export function readAggregates(doc: BaseDoc, view: ViewDef, plan: readonly PlannedRequest[], results: readonly (AggregateResult | null)[]): ServerAggregates {
  const values = new Map<string, string>();
  const counts = new Map<string, number>();
  const ambiguous = new Set<string>();
  plan.forEach((p, i) => {
    const res = results[i];
    if (!res) return;
    const seen = new Set<string>();
    for (const g of res.groups) {
      const id = p.depth < 0 ? '' : view.groups.slice(0, p.depth + 1).reduce((acc, spec, d) => `${acc}/${deviceKey(doc, spec.field, g.key[d])}`, '');
      if (seen.has(id)) ambiguous.add(id);
      seen.add(id);
      if (p.depth >= 0) counts.set(id, g.count);
      p.measures.forEach((m, k) => {
        const field = doc.fields[m.fieldId];
        const v = g.values[k];
        if (field && v !== undefined) values.set(valueKey(id, m.fieldId, m.agg), formatAggregate(v, field, m.agg));
      });
    }
    // The footer of no rows has no group: the count is 0 and the others have no value.
    if (p.depth < 0 && res.groups.length === 0) p.measures.forEach((m) => m.agg === 'count' && values.set(valueKey('', m.fieldId, m.agg), '0'));
  });
  const ok = (id: string) => !ambiguous.has(id);
  return {
    footer: (fieldId, agg) => values.get(valueKey('', fieldId, agg)),
    group: (groupId, fieldId, agg) => (ok(groupId) ? values.get(valueKey(groupId, fieldId, agg)) : undefined),
    count: (groupId) => (ok(groupId) ? counts.get(groupId) : undefined),
  };
}

/** The server's footer and group header calculations of a view, refetched when `refreshKey` changes; null while disabled or loading. */
export function useServerAggregates(baseId: string, doc: BaseDoc | null | undefined, view: ViewDef | undefined, search: string, enabled: boolean, refreshKey: string): ServerAggregates | null {
  const planJson = useMemo(() => (enabled && doc && view && view.type === 'grid' ? JSON.stringify(aggregatePlan(doc, view, search, getTodayISO())) : ''), [enabled, doc, view, search]);
  const [answer, setAnswer] = useState<{ plan: string; aggregates: ServerAggregates } | null>(null);
  useEffect(() => {
    if (!planJson || !doc || !view) return;
    let current = true;
    const plan = JSON.parse(planJson) as PlannedRequest[];
    const timer = window.setTimeout(() => {
      void Promise.allSettled(plan.map((p) => aggregateRows(baseId, p.request))).then((settled) => {
        if (!current) return;
        const results = settled.map((s) => (s.status === 'fulfilled' ? s.value : null));
        setAnswer({ plan: planJson, aggregates: readAggregates(doc, view, plan, results) });
      });
    }, 150);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
    // `doc` and `view` matter through the plan; a refetch follows the rows (`refreshKey`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, planJson, refreshKey]);
  return answer && answer.plan === planJson ? answer.aggregates : null;
}
