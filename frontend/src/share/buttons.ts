/**
 * @file buttons.ts
 * @description Class lists of the public pages' two buttons: the coral action and the outlined one.
 * Used by: the share page, the file request page and the public form page.
 */

export const PRIMARY = 'flex h-10 items-center justify-center gap-2 rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50';
export const OUTLINED = 'flex h-10 items-center justify-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
