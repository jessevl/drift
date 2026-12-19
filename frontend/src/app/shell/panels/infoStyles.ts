/**
 * @file infoStyles.ts
 * @description Class strings the Info panel's parts share: the section kicker, the outlined button and the quiet text button inside a property row.
 * Used by: InfoPanel, InfoPeople, InfoVersions.
 */

export const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
export const OUTLINED =
  'flex h-11 items-center justify-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
/** A quiet text button inside a property row ("Show all", "Manage"). */
export const ROW_LINK =
  'rounded-full px-1.5 text-[13px] font-medium text-[var(--coral-ink)] underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
