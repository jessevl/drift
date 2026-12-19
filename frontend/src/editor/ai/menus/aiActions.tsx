/**
 * @file aiActions.tsx
 * @description The AI panel's actions and its sections. An action has its words, a neutral icon, the feature it needs (one per Compass task: an
 * action whose task Compass does not list does not show) and where its result lands: `replace` changes the chosen blocks (a rewrite, a translation, a
 * list, to-dos or a table in their place), `insert` adds new blocks under them, or on the "/" line it was asked from. Sections are lists of actions, so a
 * new task is one more id in a section.
 * Used by: the AI panel (AiRewriteMenu), AiPagePanel, the review, aiLand, startAi.
 */
import type { ComponentType } from 'react';
import type { AiFeature, RewriteMode, WriteKind } from '@/api/compassApi';
import { REWRITE_MODES } from '@/editor/ai/rewriteModes';
import { ClipboardList, Globe, List, ListChecks, Pencil, Table2, type LineIconProps } from '@/items/icons/lucide';

export type AiActionId = RewriteMode | WriteKind;

export interface AiAction {
  id: AiActionId;
  label: string;
  /** The tile's word on a phone. */
  short: string;
  Icon: ComponentType<LineIconProps>;
  feature: AiFeature;
  lands: 'replace' | 'insert';
}

const SHORT: Readonly<Record<RewriteMode, string>> = { fix: 'Fix', shorter: 'Shorter', simpler: 'Simpler', formal: 'Formal', casual: 'Casual', summarize: 'Summary' };

const rewrites = Object.fromEntries(
  REWRITE_MODES.map(({ mode, label, Icon }) => [mode, { id: mode, label, short: SHORT[mode], Icon, feature: 'rewrite', lands: mode === 'summarize' ? 'insert' : 'replace' } satisfies AiAction]),
) as Record<RewriteMode, AiAction>;

export const AI_ACTIONS: Readonly<Record<AiActionId, AiAction>> = {
  ...rewrites,
  translate: { id: 'translate', label: 'Translate', short: 'Translate', Icon: Globe, feature: 'translate', lands: 'replace' },
  keypoints: { id: 'keypoints', label: 'Key points', short: 'Key points', Icon: ClipboardList, feature: 'keypoints', lands: 'insert' },
  continue: { id: 'continue', label: 'Continue writing', short: 'Continue', Icon: Pencil, feature: 'continue', lands: 'insert' },
  list: { id: 'list', label: 'List', short: 'List', Icon: List, feature: 'reshape', lands: 'replace' },
  todo: { id: 'todo', label: 'To-dos', short: 'To-dos', Icon: ListChecks, feature: 'reshape', lands: 'replace' },
  table: { id: 'table', label: 'Table', short: 'Table', Icon: Table2, feature: 'reshape', lands: 'replace' },
};

export interface AiMenuSection {
  title: string;
  ids: readonly AiActionId[];
}

/** The panel over chosen blocks (the block menu, the selection, Ctrl/Cmd+J, Aa → AI, Select blocks). */
export function blockSections(count: number): AiMenuSection[] {
  return [
    { title: count === 1 ? 'Rewrite this block' : `Rewrite ${count} blocks`, ids: ['fix', 'shorter', 'simpler', 'formal', 'casual', 'translate'] },
    { title: 'Turn into', ids: ['list', 'todo', 'table'] },
    { title: 'Add below', ids: ['summarize'] },
  ];
}

/** The panel from "/": the page above the line, the result on the line. */
export const PAGE_SECTIONS: readonly AiMenuSection[] = [{ title: 'From the page above', ids: ['continue', 'summarize', 'keypoints'] }];

/** What the page actions are called there. */
export const PAGE_LABELS: Partial<Record<AiActionId, string>> = { summarize: 'Summarize the page above', keypoints: 'Key points' };

/** The languages Translate offers (Compass's translate task; Drift's server takes these). */
export const TRANSLATE_TO: readonly { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
];

export const isRewriteMode = (id: AiActionId): id is RewriteMode => AI_ACTIONS[id].feature === 'rewrite';
