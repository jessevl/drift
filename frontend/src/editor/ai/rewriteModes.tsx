/**
 * @file rewriteModes.tsx
 * @description The rewrites of the AI menu, in its order: the menu's words and icon for each, and what the review panel calls the result. Fix spelling and grammar, Shorter, Simpler, More formal and More casual give each block back rewritten; Summarize writes a new paragraph.
 * Used by: AiRewriteMenu, RewriteReview, FormatBar.
 */
import type { ComponentType } from 'react';
import type { RewriteMode, WriteKind } from '@/api/compassApi';
import { AlignLeft, BookOpen, CheckCheck, MessageSquare, Minimize2, Stamp, type LineIconProps } from '@/items/icons/lucide';

export interface RewriteModeInfo {
  mode: RewriteMode;
  label: string;
  Icon: ComponentType<LineIconProps>;
}

export const REWRITE_MODES: readonly RewriteModeInfo[] = [
  { mode: 'fix', label: 'Fix spelling and grammar', Icon: CheckCheck },
  { mode: 'shorter', label: 'Shorter', Icon: Minimize2 },
  { mode: 'simpler', label: 'Simpler', Icon: BookOpen },
  { mode: 'formal', label: 'More formal', Icon: Stamp },
  { mode: 'casual', label: 'More casual', Icon: MessageSquare },
  { mode: 'summarize', label: 'Summarize', Icon: AlignLeft },
];

/** The label of the result's AI mark, and the words while it is written. */
export function resultLabel(mode: RewriteMode | WriteKind): { label: string; writing: string } {
  switch (mode) {
    case 'summarize':
    case 'keypoints':
      return { label: mode === 'keypoints' ? 'Key points by AI' : 'Summary by AI', writing: 'Summarizing…' };
    case 'translate':
      return { label: 'Translated by AI', writing: 'Translating…' };
    case 'continue':
      return { label: 'Written by AI', writing: 'Writing…' };
    case 'list':
    case 'todo':
      return { label: mode === 'todo' ? 'To-dos by AI' : 'List by AI', writing: 'Making a list…' };
    case 'table':
      return { label: 'Table by AI', writing: 'Making a table…' };
    default:
      return { label: 'Rewritten by AI', writing: 'Rewriting…' };
  }
}
