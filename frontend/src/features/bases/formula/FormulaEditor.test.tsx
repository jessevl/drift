/**
 * @file FormulaEditor.test.tsx
 * @description The formula editor: the result-type badge, signature help, the preview formatted like the cells, the error underline and status, and the validity it reports with each change (the stored form with ids, bare names too).
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { readBaseDoc, type BaseRow } from '@/items/bases/types';
import { FormulaEditor } from './FormulaEditor';

const doc = readBaseDoc(
  JSON.stringify({
    fields: {
      f_p: { id: 'f_p', name: 'Price', type: 'number' },
      f_n: { id: 'f_n', name: 'Name', type: 'text' },
    },
    fieldOrder: ['f_p', 'f_n'],
  }),
);
const row: BaseRow = { id: 'r1', base: 'b1', workspace: 'w', order: 'a', parentRow: '', data: { f_p: 4, f_n: 'Ada' }, calc: {}, hlc: {}, seq: 1, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' };

function setup(value = '') {
  const onChange = vi.fn();
  render(<FormulaEditor doc={doc} baseId="b1" field={null} value={value} onChange={onChange} sampleRows={[row]} />);
  const area = screen.getByLabelText('Formula') as HTMLTextAreaElement;
  const type = (text: string) => fireEvent.change(area, { target: { value: text, selectionStart: text.length } });
  return { onChange, area, type };
}

describe('FormulaEditor', () => {
  it('shows names, the result type and a preview, and stores ids', () => {
    const { onChange, type } = setup('{f_p} * 2');
    expect((screen.getByLabelText('Formula') as HTMLTextAreaElement).value).toBe('{Price} * 2');
    expect(screen.getByTestId('formula-result-type').textContent).toBe('Number');
    expect(screen.getByTestId('formula-preview').textContent).toContain('8');
    type('Price > 3');
    expect(onChange).toHaveBeenLastCalledWith('{f_p} > 3', true);
    expect(screen.getByTestId('formula-result-type').textContent).toBe('True or false');
    expect(screen.getByTestId('formula-preview').textContent).toContain('true');
  });

  it('reports a syntax error as invalid, with the message and an underline', () => {
    const { onChange, type } = setup();
    type('round({Price}, ');
    expect(onChange).toHaveBeenLastCalledWith('round({f_p}, ', false);
    expect(screen.getByTestId('formula-status').textContent).toMatch(/expected|unexpected/);
    expect(screen.getByTestId('formula-highlight').querySelector('.decoration-wavy')).not.toBeNull();
  });

  it('reports a reference still being typed as invalid, and stores it open', () => {
    const { onChange, type } = setup();
    type('{Price} + {Price');
    expect(onChange).toHaveBeenLastCalledWith('{f_p} + {Price', false);
    expect(screen.getByTestId('formula-status').textContent).toContain('is not closed');
  });

  it('reports an unknown field as invalid', () => {
    const { onChange, type } = setup();
    type('{Nope} + 1');
    expect(onChange).toHaveBeenLastCalledWith('{Nope} + 1', false);
    expect(screen.getByTestId('formula-status').textContent).toContain('Unknown field: Nope');
  });

  it('shows the signature and docs of the function the caret is in', () => {
    const { type } = setup();
    type('padStart({Name}, ');
    const sig = screen.getByTestId('formula-signature');
    expect(sig.textContent).toContain('padStart(text, length, [pad])');
    expect(sig.textContent).toContain('padded at the start');
  });

  it('keeps coloring through an unclosed text', () => {
    const { type } = setup();
    type('upper("abc');
    expect(screen.getByTestId('formula-highlight').textContent).toBe('upper("abc');
    expect(screen.getByTestId('formula-highlight').querySelector('.text-\\[var\\(--hue-green-ink\\)\\]')?.textContent).toContain('"abc');
  });
});
