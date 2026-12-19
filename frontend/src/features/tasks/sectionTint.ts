/**
 * @file sectionTint.ts
 * @description The subtle background a section's color gives its board column and list header: the color mixed into the paper token, so it follows both themes and never gets loud.
 * Used by: the board columns and the task group headers.
 */
import type { CSSProperties } from 'react';
import { strokeOf } from '@frameer/lib/hues';

/** Style for a surface tinted by a section color; undefined when the section has none. */
export function sectionTintStyle(color: string | undefined): CSSProperties | undefined {
  const stroke = strokeOf(color);
  return stroke ? { backgroundColor: `color-mix(in srgb, ${stroke} 9%, var(--paper))` } : undefined;
}
