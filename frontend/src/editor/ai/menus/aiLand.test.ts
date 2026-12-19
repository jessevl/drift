/**
 * @file aiLand.test.ts
 * @description Landing an AI result through the page's AI host: rewrites and translations as word edits, a summary below, Key points and Continue
 * writing on the "/" line, a list, to-dos or a table in place of the blocks; an editor without new blocks keeps only the rewrites and the summary.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AiPageHost } from '../aiHost';
import type { RewriteTarget } from '../rewriteTarget';
import type { AiActionId } from './aiActions';
import { canLand, landResult } from './aiLand';

const target: RewriteTarget = { parts: [], skipped: 0, lastBlockId: 'b2' };

function base() {
  return {
    root: () => null,
    readOnly: () => false,
    target: () => null,
    stillAsAsked: () => true,
    applyRewrite: vi.fn(() => true),
    insertSummary: vi.fn(() => true),
    endSelection: () => undefined,
  } satisfies AiPageHost;
}
const host = () => ({ ...base(), insertBlocks: vi.fn(() => true), aboveTarget: () => target });

describe('landResult', () => {
  it('puts rewrites and translations in as word edits, and a summary below', () => {
    const h = host();
    landResult(h, 'shorter', target, { blocks: ['a', 'b'] });
    landResult(h, 'translate', target, { blocks: ['c'] });
    expect(h.applyRewrite.mock.calls).toEqual([[target, ['a', 'b']], [target, ['c']]]);
    landResult(h, 'summarize', target, { blocks: ['In short.'] });
    expect(h.insertSummary).toHaveBeenCalledWith(target, 'In short.');
  });

  it('writes new blocks on the line, below or in place', () => {
    const h = host();
    landResult(h, 'keypoints', target, { blocks: ['Dek.', 'One.', 'Two.'] }, 'line');
    expect(h.insertBlocks).toHaveBeenLastCalledWith(target, [{ kind: 'paragraph', text: 'Dek.' }, { kind: 'bulleted', text: 'One.' }, { kind: 'bulleted', text: 'Two.' }], { line: 'line' });
    landResult(h, 'summarize', target, { blocks: ['Page in short.'] }, 'line');
    expect(h.insertBlocks).toHaveBeenLastCalledWith(target, [{ kind: 'paragraph', text: 'Page in short.' }], { line: 'line' });
    landResult(h, 'todo', target, { blocks: ['Call Anna'] });
    expect(h.insertBlocks).toHaveBeenLastCalledWith(target, [{ kind: 'todo', text: 'Call Anna' }], 'replace');
    landResult(h, 'table', target, { blocks: [], rows: [['Oven', 'Price'], ['AEG', '749']] });
    expect(h.insertBlocks).toHaveBeenLastCalledWith(target, [{ kind: 'table', rows: [['Oven', 'Price'], ['AEG', '749']] }], 'replace');
  });

  it('refuses a table without a body row', () => {
    const h = host();
    landResult(h, 'table', target, { blocks: [], rows: [['Oven', 'Price']] });
    expect(h.insertBlocks).toHaveBeenLastCalledWith(target, [], 'replace');
  });

  it('keeps only what an editor without new blocks can write', () => {
    const h = base();
    const ids: AiActionId[] = ['fix', 'translate', 'summarize', 'list', 'table', 'keypoints'];
    expect(ids.filter((id) => canLand(h, id, false))).toEqual(['fix', 'translate', 'summarize']);
    expect(canLand(h, 'continue', true)).toBe(false);
    expect(canLand(host(), 'continue', true)).toBe(true);
    expect(landResult(h, 'list', target, { blocks: ['x'] })).toBe(false);
  });
});
