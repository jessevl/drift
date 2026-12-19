/**
 * @file dragLayer.test.ts
 * @description Tests the drag layer: the lifted card is handed to the browser as the drag image (with the count chip for a stack), the sink and the gulp are skipped with reduced motion, and the gulp marks the target for a moment.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import type { DragEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerDrop, liftCard } from './dragLayer';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function stubMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query }));
}

describe('liftCard', () => {
  it('hands a tilted card with the title as the drag image, and a count chip for a stack', () => {
    stubMotion(false);
    const setDragImage = vi.fn();
    liftCard({ dataTransfer: { setDragImage } } as unknown as DragEvent, ['Mortgage offer.pdf', 'Receipt.pdf', 'Lease.pdf']);
    expect(setDragImage).toHaveBeenCalledOnce();
    const holder = setDragImage.mock.calls[0]?.[0] as HTMLElement;
    const card = holder.querySelector<HTMLElement>('[data-drag-card]');
    expect(card?.textContent).toBe('3Mortgage offer.pdf');
    expect(card?.style.transform).toBe('rotate(-3deg)');
  });

  it('is a plain card without a tilt for reduced motion, and has no chip for one item', () => {
    stubMotion(true);
    const setDragImage = vi.fn();
    liftCard({ dataTransfer: { setDragImage } } as unknown as DragEvent, ['Notes']);
    const card = (setDragImage.mock.calls[0]?.[0] as HTMLElement).querySelector<HTMLElement>('[data-drag-card]');
    expect(card?.textContent).toBe('Notes');
    expect(card?.style.transform).toBe('none');
  });
});

describe('answerDrop', () => {
  it('gulps the target once and sinks a card, then cleans up', () => {
    stubMotion(false);
    vi.useFakeTimers();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const animate = vi.fn(() => ({}) as Animation);
    HTMLElement.prototype.animate = animate;
    answerDrop({ currentTarget: target, clientX: 10, clientY: 20 } as unknown as DragEvent, 3);
    expect(target.dataset.gulp).toBe('true');
    expect(animate).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(target.dataset.gulp).toBeUndefined();
  });

  it('does nothing with reduced motion', () => {
    stubMotion(true);
    const target = document.createElement('div');
    const animate = vi.fn();
    HTMLElement.prototype.animate = animate;
    answerDrop({ currentTarget: target, clientX: 10, clientY: 20 } as unknown as DragEvent, 3);
    expect(target.dataset.gulp).toBeUndefined();
    expect(animate).not.toHaveBeenCalled();
  });
});
