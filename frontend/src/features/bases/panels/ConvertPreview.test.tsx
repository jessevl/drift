/**
 * @file ConvertPreview.test.tsx
 * @description The field conversion preview: counts and samples from the dry run, applying on confirm, and the way out when the preview is not available.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConvertResult } from '@/api/baseFieldsApi';
import { isConvertible } from './convertTypes';
import { ConvertPreview } from './ConvertPreview';

// A plain function, not vi.fn: a vi.fn that returns a rejected promise reports the rejection as unhandled.
let answers: Array<() => Promise<unknown>> = [];
const calls: unknown[][] = [];
vi.mock('@/api/baseFieldsApi', () => ({
  convertField: (...args: unknown[]) => {
    calls.push(args);
    const next = answers.length > 1 ? answers.shift() : answers[0];
    return next ? next() : Promise.reject(new Error('no answer'));
  },
}));

const preview: ConvertResult = {
  field: 'f_qty',
  from: 'text',
  to: 'number',
  converted: 120,
  unchanged: 3,
  failed: 2,
  newOptions: [],
  applied: false,
  samples: [
    { row: 'r1', before: '12', after: 12, status: 'converted' },
    { row: 'r2', before: 'n/a', after: null, status: 'failed', kept: 'n/a' },
  ],
};

function mount(over: Partial<Parameters<typeof ConvertPreview>[0]> = {}) {
  const props = { baseId: 'b1', fieldId: 'f_qty', to: 'number' as const, toLabel: 'Number', onApplied: vi.fn(), onChangeAnyway: vi.fn(), onCancel: vi.fn(), ...over };
  render(<ConvertPreview {...props} />);
  return props;
}

beforeEach(() => {
  answers = [];
  calls.length = 0;
});

describe('ConvertPreview', () => {
  it('shows the counts and a sample of before and after values from the dry run', async () => {
    answers = [() => Promise.resolve(preview)];
    mount();
    expect(await screen.findByTestId('convert-counts')).toHaveTextContent('120 cells convert, 3 stay as they are, 2 do not fit');
    expect(screen.getAllByTestId('convert-sample')).toHaveLength(2);
    expect(screen.getByText(/kept as text/)).toBeInTheDocument();
    expect(calls[0]).toEqual(['b1', 'f_qty', 'number', false]);
  });

  it('applies the conversion only on confirm', async () => {
    answers = [() => Promise.resolve(preview), () => Promise.resolve({ ...preview, applied: true })];
    const props = mount();
    fireEvent.click(await screen.findByTestId('convert-apply'));
    await waitFor(() => expect(props.onApplied).toHaveBeenCalled());
    expect(calls[calls.length - 1]).toEqual(['b1', 'f_qty', 'number', true]);
  });

  it('offers a plain type change when the preview is not available, and cancel', async () => {
    answers = [() => Promise.reject(new Error('Failed to fetch'))];
    const props = mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch');
    fireEvent.click(screen.getByRole('button', { name: 'Change type only' }));
    expect(props.onChangeAnyway).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancel).toHaveBeenCalled();
  });
});

describe('isConvertible', () => {
  it('covers the families the server converts between, and nothing else', () => {
    expect(isConvertible('text', 'number')).toBe(true);
    expect(isConvertible('longText', 'url')).toBe(true);
    expect(isConvertible('select', 'multiSelect')).toBe(true);
    expect(isConvertible('number', 'number')).toBe(false);
    expect(isConvertible('text', 'relation')).toBe(false);
    expect(isConvertible('formula', 'text')).toBe(false);
  });
});
