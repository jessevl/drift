/**
 * @file arrange.test.ts
 * @description Tests Align and Distribute geometry, Find in board, and the mixed-selection rule of the style controls.
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { alignShifts, distributeShifts, type Box } from './arrange';
import { findText } from './findText';
import { styleControls, type OptionControl } from './styleControls';
import { INITIAL_TOOLBAR_STATE, type ToolbarState } from './toolbarState';

const box = (id: string, x: number, y: number, width = 10, height = 10): Box => ({ id, x, y, width, height });

describe('alignShifts', () => {
  const boxes = [box('a', 0, 0), box('b', 50, 20, 20, 30), box('c', 100, 90)];

  it('aligns left, right, top and bottom to the common bounds', () => {
    expect(alignShifts(boxes, 'left').get('b')).toEqual({ dx: -50, dy: 0 });
    expect(alignShifts(boxes, 'right').get('a')).toEqual({ dx: 100, dy: 0 });
    expect(alignShifts(boxes, 'top').get('c')).toEqual({ dx: 0, dy: -90 });
    expect(alignShifts(boxes, 'bottom').get('a')).toEqual({ dx: 0, dy: 90 });
  });

  it('centres on the common centre', () => {
    expect(alignShifts(boxes, 'centerX').get('a')).toEqual({ dx: 50, dy: 0 });
    expect(alignShifts(boxes, 'centerY').get('c')).toEqual({ dx: 0, dy: -45 });
  });

  it('leaves boxes that already sit right, and does nothing for one box', () => {
    expect(alignShifts(boxes, 'left').has('a')).toBe(false);
    expect(alignShifts([box('a', 5, 5)], 'left').size).toBe(0);
  });
});

describe('distributeShifts', () => {
  it('makes the gaps equal and keeps the outer two in place', () => {
    const shifts = distributeShifts([box('a', 0, 0), box('b', 20, 0), box('c', 90, 0)], 'x');
    // Span 100, three boxes of 10: gaps of 35, so b starts at 45.
    expect(shifts.get('b')).toEqual({ dx: 25, dy: 0 });
    expect(shifts.has('a')).toBe(false);
    expect(shifts.has('c')).toBe(false);
  });

  it('needs three boxes', () => {
    expect(distributeShifts([box('a', 0, 0), box('b', 20, 0)], 'x').size).toBe(0);
  });
});

describe('findText', () => {
  const text = (id: string, content: string, extra: Record<string, unknown> = {}) => ({ id, type: 'text', text: content, isDeleted: false, containerId: null, ...extra }) as unknown as ExcalidrawElement;

  it('finds text case-insensitively and reports the container of bound text', () => {
    const elements = [text('t1', 'Hello World'), text('t2', 'bound hello', { containerId: 'box' }), text('t3', 'nothing'), text('t4', 'hello gone', { isDeleted: true })];
    expect(findText(elements, 'HELLO')).toEqual(['t1', 'box']);
  });

  it('finds nothing for an empty query', () => {
    expect(findText([text('t1', 'a')], '  ')).toEqual([]);
  });
});

describe('styleControls with a mixed selection', () => {
  const shape = { id: 'a', type: 'rectangle' } as unknown as ExcalidrawElement;
  const state = (mixed: ToolbarState['style']['mixed']): ToolbarState => ({
    ...INITIAL_TOOLBAR_STATE,
    selected: [shape, { ...shape, id: 'b' } as ExcalidrawElement],
    style: { ...INITIAL_TOOLBAR_STATE.style, mixed },
  });

  it('shows no current option and a Mixed face where the selection disagrees', () => {
    const width = styleControls(state(['strokeWidth'])).find((c): c is OptionControl => c.id === 'width');
    expect(width?.value).toBeUndefined();
    expect(width?.face).toBe('Mixed');
    const agreed = styleControls(state([])).find((c): c is OptionControl => c.id === 'width');
    expect(agreed?.value).toBe(2);
    expect(agreed?.face).toBe('Medium');
  });

  it('shows nothing when nothing is selected and the tool does not draw', () => {
    expect(styleControls(INITIAL_TOOLBAR_STATE)).toEqual([]);
  });

  it('builds the style patch of an option', () => {
    const dashed = styleControls(state([])).find((c): c is OptionControl => c.id === 'strokeStyle');
    expect(dashed?.apply('dashed')).toEqual({ strokeStyle: 'dashed' });
  });
});
