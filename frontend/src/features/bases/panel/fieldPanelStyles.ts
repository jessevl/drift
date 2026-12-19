/**
 * @file fieldPanelStyles.ts
 * @description The class strings of the field panel's labels, inputs and buttons, so its sections look alike, and of the selects beside a setting's name in a chart's settings.
 * Used by: the field panel, its editor of an existing field and its new-field form, the sub-panel header and the chart settings.
 */
export const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
export const FOCUS = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
export const LABEL = 'flex flex-col gap-1 text-xs text-[var(--ink-2)]';
export const INPUT = 'h-8 w-full min-w-0 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] focus:border-[var(--focus-ring)] focus:outline-none';
export const TEXTAREA = 'min-h-[52px] w-full min-w-0 resize-y rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 py-1.5 text-[13px] leading-5 text-[var(--ink)] focus:border-[var(--focus-ring)] focus:outline-none';
export const SELECT = 'h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';
export const PRIMARY = `h-8 self-start rounded-md bg-[var(--coral-strong)] px-3 text-[13px] font-medium text-[var(--color-button-primary-text)] hover:brightness-105 disabled:opacity-50 ${FOCUS}`;
export const NOTE = 'text-xs leading-[18px] text-[var(--ink-2)]';
/** A select beside its setting's name (the caller sets its width). */
export const SETTING_SELECT = 'h-8 min-w-0 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
