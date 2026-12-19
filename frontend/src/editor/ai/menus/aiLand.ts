/**
 * @file aiLand.ts
 * @description Putting an accepted AI result in the page, through the page's AI host, whichever editor it is. Text that keeps the blocks
 * (rewrites, Translate) goes in as word edits; a summary under the chosen blocks as a paragraph; Key points, Continue writing, a list, to-dos or a table as
 * new blocks (AiBlock): on the "/" line, which they replace, below the chosen blocks, or in their place. One step of the history each (one Undo), and only
 * when the blocks still read as asked.
 * Used by: AiPagePanel.
 */
import type { AiResult } from '@/api/compassApi';
import type { AiBlock, AiPageHost } from '../aiHost';
import type { RewriteTarget } from '../rewriteTarget';
import { AI_ACTIONS, type AiActionId } from './aiActions';

/** The blocks a result becomes. */
function blocksOf(mode: AiActionId, result: Pick<AiResult, 'blocks' | 'rows'>): AiBlock[] {
  if (mode === 'table') return result.rows && result.rows.length > 1 ? [{ kind: 'table', rows: result.rows }] : [];
  if (mode === 'list' || mode === 'todo') return result.blocks.map((text) => ({ kind: mode === 'list' ? 'bulleted' : 'todo', text }));
  if (mode === 'keypoints') {
    const [dek, ...points] = result.blocks;
    return [...(dek ? [{ kind: 'paragraph', text: dek } as const] : []), ...points.map((text) => ({ kind: 'bulleted', text }) as const)];
  }
  return result.blocks.filter((text) => text.trim() !== '').map((text) => ({ kind: 'paragraph', text }));
}

/** Whether the page's editor can write what an action makes (the rewrites need nothing more than every host has). */
export function canLand(host: AiPageHost, mode: AiActionId, fromLine: boolean): boolean {
  const { lands, feature } = AI_ACTIONS[mode];
  if (fromLine) return !!host.insertBlocks && !!host.aboveTarget;
  return (lands === 'replace' && feature !== 'reshape') || mode === 'summarize' || !!host.insertBlocks;
}

/** Puts the result in the page; false when the page changed since it was asked (or the result is empty). `at` is the "/" line the result replaces. */
export function landResult(host: AiPageHost, mode: AiActionId, target: RewriteTarget, result: Pick<AiResult, 'blocks' | 'rows'>, at?: string): boolean {
  const { lands, feature } = AI_ACTIONS[mode];
  if (lands === 'replace' && feature !== 'reshape') return host.applyRewrite(target, result.blocks);
  if (mode === 'summarize' && !at) return host.insertSummary(target, result.blocks[0] ?? '');
  if (!host.insertBlocks) return false;
  return host.insertBlocks(target, blocksOf(mode, result), at ? { line: at } : lands === 'insert' ? 'below' : 'replace');
}
