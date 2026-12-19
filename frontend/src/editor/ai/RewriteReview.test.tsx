/**
 * @file RewriteReview.test.tsx
 * @description "Rewritten by AI": the text shows as it is written, then each block as a diff; it reaches the page only through "Use this"; an unchanged text offers nothing to accept; a summary is offered as "Add below"; a translation shows as itself, key points from "/" as a sentence and bullets to "Add here", a table as a table to "Replace"; a failure offers Try again.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RewriteTarget } from './rewriteTarget';

// Each test sets its own answer. No beforeEach reset: in Vitest 5 a spy that was cleared or reset reports a rejection it hands back as the test's failure, even when the caller handles it.
const rewrite = vi.hoisted(() => vi.fn());
const write = vi.hoisted(() => vi.fn());
vi.mock('@/api/compassApi', () => ({ aiRewrite: rewrite, aiWrite: write }));

const { RewriteReview } = await import('./RewriteReview');

const part = (blockId: string, type: string, text: string) => ({ blockId, type, from: 0, to: text.length, text, blockText: text });
const target: RewriteTarget = { parts: [part('a', 'HeadingTwo', 'Planing'), part('b', 'Paragraph', 'we shoud meet tuesday')], skipped: 1, lastBlockId: 'c' };
const props = { workspace: 'w', target, tools: null, onRetry: vi.fn(), onClose: vi.fn() };

describe('RewriteReview', () => {
  it('shows a diff per block and hands the texts over only on "Use this"', async () => {
    rewrite.mockImplementation(async (_w: string, _m: string, _b: string[], onText?: (s: string) => void) => {
      onText?.('Planning\n\nWe should');
      return { blocks: ['Planning', 'We should meet on Tuesday.'], model: 'Qwen3.5-4B' };
    });
    const onAccept = vi.fn();
    render(<RewriteReview {...props} mode="fix" onAccept={onAccept} />);
    const diffs = await screen.findAllByTestId('ai-rewrite-diff');
    expect(diffs).toHaveLength(2);
    expect(diffs[0]?.className).toContain('font-semibold');
    expect(diffs[1]?.querySelector('del')?.textContent).toContain('shoud');
    expect(diffs[1]?.querySelector('ins')?.textContent).toContain('should');
    expect(screen.getByText('1 block that is not text stays as it is.')).toBeTruthy();
    expect(rewrite).toHaveBeenCalledWith('w', 'fix', ['Planing', 'we shoud meet tuesday'], expect.any(Function), expect.any(AbortSignal));
    expect(onAccept).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use this' }));
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ blocks: ['Planning', 'We should meet on Tuesday.'] }));
  });

  it('says there is nothing to change when nothing changes', async () => {
    rewrite.mockResolvedValue({ blocks: ['Planing', 'we shoud meet tuesday'], model: 'm' });
    render(<RewriteReview {...props} mode="fix" onAccept={vi.fn()} />);
    expect(await screen.findByText('No mistakes found: nothing to change.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
  });

  it('offers a summary to add below', async () => {
    rewrite.mockResolvedValue({ blocks: ['They meet on Tuesday.'], model: 'm' });
    const onAccept = vi.fn();
    render(<RewriteReview {...props} mode="summarize" onAccept={onAccept} />);
    expect((await screen.findByTestId('ai-rewrite-summary')).textContent).toBe('They meet on Tuesday.');
    expect(screen.getByRole('note', { name: /Summary by AI/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add below' }));
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ blocks: ['They meet on Tuesday.'] }));
  });

  it('offers Try again when Compass gives nothing', async () => {
    rewrite.mockImplementation(async () => {
      throw new Error('busy');
    });
    const onRetry = vi.fn();
    render(<RewriteReview {...props} mode="shorter" onAccept={vi.fn()} onRetry={onRetry} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('asks Translate in the chosen language and shows the translation itself', async () => {
    write.mockResolvedValue({ blocks: ['Planning', 'We moeten dinsdag afspreken'], model: 'm' });
    const onAccept = vi.fn();
    render(<RewriteReview {...props} mode="translate" to="nl" onAccept={onAccept} />);
    expect((await screen.findByTestId('ai-rewrite-summary')).textContent).toContain('We moeten dinsdag afspreken');
    expect(write).toHaveBeenLastCalledWith('w', 'translate', ['Planing', 'we shoud meet tuesday'], { to: 'nl' }, expect.any(Function), expect.any(AbortSignal));
    expect(screen.getByRole('note', { name: /Translated by AI/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use this' }));
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ blocks: ['Planning', 'We moeten dinsdag afspreken'] }));
  });

  it('offers key points from "/" to add on the line', async () => {
    write.mockResolvedValue({ blocks: ['They meet on Tuesday.', 'Tiles first.', 'Oven included.'], model: 'm' });
    render(<RewriteReview {...props} mode="keypoints" here onAccept={vi.fn()} />);
    const list = await screen.findByTestId('ai-result-list');
    expect(list.querySelector('p')?.textContent).toBe('They meet on Tuesday.');
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add here' })).toBeTruthy();
  });

  it('shows a table with its header row to replace the blocks', async () => {
    write.mockResolvedValue({ blocks: [], rows: [['Oven', 'Price'], ['Bosch', '899']], model: 'm' });
    const onAccept = vi.fn();
    render(<RewriteReview {...props} mode="table" onAccept={onAccept} />);
    const table = await screen.findByTestId('ai-result-table');
    expect(Array.from(table.querySelectorAll('th')).map((th) => th.textContent)).toEqual(['Oven', 'Price']);
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ rows: [['Oven', 'Price'], ['Bosch', '899']] }));
  });
});
