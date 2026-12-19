/**
 * @file CompassUsage.tsx
 * @description Settings › Compass, AI use, for the server owner: what Drift asked of Compass in the last 24 hours or 7 days (a segmented choice right of the heading), as Compass counts it (`GET /api/compass/usage`, passed on from Compass's `/v1/usage`): requests and how many failed, the typical and slow wait, the compute time and how much came from the cache (statistics tiles), and the compute per function as bars. Counts and timings only. A Compass that does not count its use yet, or none at all, is said in one line.
 * Used by: CompassSettings.
 */
import { useEffect, useState } from 'react';
import { Segmented } from '@frameer/components';
import { Note, StatBars, StatTile, StatTiles, StatsGroup } from '@frameer/settings';
import { fetchCompassUsage, type CompassUsage as Usage } from '@/api/compassApi';
import { computeWords, failedWords, functionWords, msWords } from './compassText';

type Range = '24h' | '7d';
type Loaded = { kind: 'usage'; usage: Usage } | { kind: 'none' } | { kind: 'failed' } | null;

function status(error: unknown): number {
  return typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number' ? error.status : 0;
}

export function CompassUsage() {
  const [range, setRange] = useState<Range>('24h');
  const [loaded, setLoaded] = useState<Loaded>(null);
  useEffect(() => {
    let live = true;
    fetchCompassUsage().then(
      (usage) => live && setLoaded({ kind: 'usage', usage }),
      (error: unknown) => live && setLoaded(status(error) === 404 ? { kind: 'none' } : { kind: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, []);

  const slice = loaded?.kind === 'usage' ? loaded.usage.windows[range] : undefined;
  const total = slice?.total ?? {};
  const requests = total.requests ?? 0;
  const functions = Object.entries(slice?.functions ?? {})
    .filter(([, counters]) => (counters.requests ?? 0) > 0 || (counters.compute_s ?? 0) > 0)
    .map(([name, counters]) => ({ id: name, label: functionWords(name), value: counters.compute_s ?? 0, hint: `${(counters.requests ?? 0).toLocaleString()} ${counters.requests === 1 ? 'request' : 'requests'}` }))
    .sort((a, b) => b.value - a.value);

  return (
    <StatsGroup
      title="AI use"
      testId="compass-usage"
      action={loaded?.kind === 'usage' ? <Segmented<Range> label="Period" options={[{ id: '24h', label: '24 h' }, { id: '7d', label: '7 days' }]} value={range} onChange={setRange} /> : undefined}
      foot="As Compass counts it: counts and timings only, never what was asked."
    >
      {loaded === null ? (
        <Note role="status">Loading…</Note>
      ) : loaded.kind === 'none' ? (
        <Note testId="compass-usage-none">This Compass does not count its use yet.</Note>
      ) : loaded.kind === 'failed' ? (
        <Note role="alert">Compass did not say how much it was used.</Note>
      ) : requests === 0 ? (
        <Note testId="compass-usage-empty">Drift asked nothing of Compass {range === '24h' ? 'in the last 24 hours' : 'in the last 7 days'}.</Note>
      ) : (
        <>
          <StatTiles label="AI use in numbers">
            <StatTile line="send" label="Requests" value={requests.toLocaleString()} hint={failedWords(total)} testId="usage-requests" />
            <StatTile line="timer" label="Typical wait" value={msWords(total.latency?.p50_ms ?? 0)} hint={`Slow ones ${msWords(total.latency?.p95_ms ?? 0)}`} testId="usage-latency" />
            <StatTile line="cpu" label="Compute" value={computeWords(total.compute_s ?? 0)} hint={`${(total.cached ?? 0).toLocaleString()} from the cache`} testId="usage-compute" />
          </StatTiles>
          {functions.length > 0 ? <StatBars label="Compute per function" bars={functions} format={computeWords} testId="usage-functions" /> : null}
        </>
      )}
    </StatsGroup>
  );
}
