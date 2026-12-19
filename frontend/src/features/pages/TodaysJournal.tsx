/**
 * @file TodaysJournal.tsx
 * @description The `/pages/today` stage: opens (or makes) today's journal page and goes to it, replacing this entry in the history so Back does not return here.
 * Used by: the `/pages/today` route.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { requestBodyFocus } from '@/editor/focusBodyEvent';
import { openTodaysJournal } from './journal';

export function TodaysJournal() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Once per visit: a second run (React strict mode) would make the page twice.
    if (started.current) return;
    started.current = true;
    openTodaysJournal()
      .then((page) => {
        requestBodyFocus(page.id);
        return navigate({ to: '/i/$id', params: { id: page.id }, replace: true });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not open the journal'));
  }, [navigate]);

  return (
    <section aria-labelledby="stage-title" className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
      <h1 id="stage-title" className="text-[21px] font-semibold text-[var(--ink)]">
        {error ? 'The journal is not available' : 'Opening today’s journal…'}
      </h1>
      {error ? <p className="text-sm text-[var(--ink-2)]">{error}</p> : null}
    </section>
  );
}
