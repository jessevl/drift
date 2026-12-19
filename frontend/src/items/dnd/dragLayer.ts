/**
 * @file dragLayer.ts
 * @description The one drag layer of items and tasks: the lifted card the browser carries under the pointer (a stacked card with the title, the count chip and a deep shadow, tilted 3 degrees), the card that sinks into a target when it is dropped, and the gulp the target answers with. Every drag source and drop target in Drive, the tree and the task views goes through here, so the motion reads the same everywhere.
 *
 * The browser draws the drag image itself, so the lifted card is a throwaway element handed to `setDragImage`. With reduced motion nothing here moves: the sink and the gulp are skipped, and the states (ring, hint) stay.
 * Used by: dragSourceProps, taskDragProps, useDropTarget, useTaskListDropTarget.
 */
import type { DragEvent } from 'react';

/** How long the card takes to sink into the target, in milliseconds (320 ms). */
const SINK_MS = 320;
/** How long the target's gulp lasts. */
const GULP_MS = 900;

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The card's element: the title, and the count chip when more than one thing is dragged. */
function cardElement(title: string, count: number, tilt: boolean): HTMLElement {
  const card = document.createElement('div');
  card.dataset.dragCard = 'true';
  Object.assign(card.style, {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    maxWidth: '260px',
    height: '34px',
    padding: '0 12px 0 8px',
    boxSizing: 'border-box',
    borderRadius: '12px',
    border: '1px solid var(--line-2)',
    background: 'var(--paper)',
    color: 'var(--ink)',
    font: '500 13px/1 var(--font-sans, system-ui)',
    // A second and third sheet peek out from under a stack.
    boxShadow: count > 1 ? '3px 3px 0 -1px var(--paper), 3px 3px 0 0 var(--line-2), 6px 6px 0 -1px var(--paper), 6px 6px 0 0 var(--line-2), var(--shadow-float)' : 'var(--shadow-float)',
    transform: tilt ? 'rotate(-3deg)' : 'none',
  });
  if (count > 1) {
    const chip = document.createElement('span');
    chip.textContent = String(count);
    Object.assign(chip.style, {
      display: 'inline-grid',
      placeItems: 'center',
      minWidth: '20px',
      height: '20px',
      padding: '0 5px',
      boxSizing: 'border-box',
      borderRadius: '999px',
      background: 'var(--coral)',
      color: 'var(--color-button-primary-text, #fff)',
      font: '600 11px/1 var(--font-sans, system-ui)',
    });
    card.appendChild(chip);
  }
  if (title !== '') {
    const label = document.createElement('span');
    label.textContent = title;
    Object.assign(label.style, { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    card.appendChild(label);
  }
  return card;
}

/** Makes the lifted card the drag image of this drag. `titles` are the names of the dragged things; the first is shown. */
export function liftCard(event: DragEvent, titles: readonly string[]): void {
  const first = titles[0];
  if (first === undefined || typeof event.dataTransfer.setDragImage !== 'function') return;
  // The wrapper leaves room for the tilt and the shadow, which the snapshot would otherwise clip.
  const holder = document.createElement('div');
  Object.assign(holder.style, { position: 'fixed', top: '-1000px', left: '0', padding: '14px' });
  holder.appendChild(cardElement(first, titles.length, !reducedMotion()));
  document.body.appendChild(holder);
  event.dataTransfer.setDragImage(holder, 24, 30);
  window.setTimeout(() => holder.remove(), 0);
}

/** The card shrinks into the point where the drop happened (the target's pocket), then goes. */
function sinkCard(x: number, y: number, count: number): void {
  if (reducedMotion()) return;
  const holder = document.createElement('div');
  Object.assign(holder.style, { position: 'fixed', left: `${x - 20}px`, top: `${y - 17}px`, zIndex: '330', pointerEvents: 'none' });
  holder.setAttribute('aria-hidden', 'true');
  holder.appendChild(cardElement('', count, true));
  document.body.appendChild(holder);
  if (typeof holder.animate !== 'function') {
    holder.remove();
    return;
  }
  const sink = holder.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: 'translate(18px, 40px) scale(0.3)', opacity: 0 },
    ],
    { duration: SINK_MS, easing: 'ease-in', fill: 'forwards' },
  );
  sink.onfinish = () => holder.remove();
}

/** The target answers a drop with one gulp (it grows a little, then settles). */
function gulp(target: EventTarget | null): void {
  if (reducedMotion() || !(target instanceof HTMLElement)) return;
  target.dataset.gulp = 'true';
  window.setTimeout(() => {
    delete target.dataset.gulp;
  }, GULP_MS);
}

/** The whole drop answer: the card sinks to the pointer and the target gulps (a board column) or flashes (a wide region: a day's section, the agenda's timeline). */
export function answerDrop(event: DragEvent, count: number): void {
  sinkCard(event.clientX, event.clientY, count);
  gulp(event.currentTarget);
}
