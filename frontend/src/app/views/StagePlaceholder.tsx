/**
 * @file StagePlaceholder.tsx
 * @description The body of a stage while its view opens: a picture (a section's object breathing), a heading and one line of text.
 * Used by: RouteViews.
 */
import type { ReactNode } from 'react';

export function StagePlaceholder({ title, picture, children }: { title: ReactNode; picture?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 p-8 text-center" aria-labelledby="stage-title" data-testid="stage-placeholder">
      {picture}
      <h1 id="stage-title" className="text-[21px] font-semibold text-[var(--ink)]">
        {title}
      </h1>
      <p className="max-w-md text-sm text-[var(--ink-2)]">{children ?? 'Nothing to show here.'}</p>
    </section>
  );
}
