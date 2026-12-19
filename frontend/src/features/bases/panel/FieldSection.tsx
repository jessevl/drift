/**
 * @file FieldSection.tsx
 * @description A section of the field panel, under its kicker (the panel convention: an 11 px uppercase heading, rows 6 px apart under it).
 * Used by: the field panel's editor of an existing field and its new-field form.
 */
import type { ReactNode } from 'react';
import { KICKER } from './fieldPanelStyles';

/** A `<section>` named by its kicker, its rows under it. */
export function Section({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <section aria-label={label} data-testid={testId} className="flex min-w-0 flex-col gap-1.5">
      <h3 className={KICKER}>{label}</h3>
      {children}
    </section>
  );
}
