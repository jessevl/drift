/**
 * @file pastedLines.ts
 * @description Reads text pasted into the quick-add field as a list: two or more non-empty lines are several tasks, with a leading bullet, checkbox or number ("- ", "* ", "• ", "[ ] ", "1. ") dropped. One line is just text. Pure, so the rules are tested.
 * Used by: the quick-add field.
 */

const LEADING = /^\s*(?:[-*•–]\s+|\[[ xX]?\]\s*|\d{1,3}[.)]\s+)+/;

/** The lines to add as tasks, or null when the paste is a single line (it goes into the field as it is). */
export function pastedLines(text: string): string[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(LEADING, '').trim())
    .filter(Boolean);
  return lines.length >= 2 ? lines.slice(0, 200) : null;
}
