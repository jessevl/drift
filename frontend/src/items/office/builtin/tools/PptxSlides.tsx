/**
 * @file PptxSlides.tsx
 * @description PowerPoint's slides in Drift's section pane, as designed: the pane's heading becomes "Slides" with a "+" (New slide), and the pane lists the slides as numbered thumbnails, the current one ringed in coral. A click opens the slide; Up and Down move between slides, Alt+Up and Alt+Down move the slide, Delete deletes it; a right click (or the Menu key, or a long press) opens New slide, Duplicate, Move earlier and later and Delete.
 *
 * BetterOffice 0.6.1 has no prop to draw its slide strip elsewhere and no host API for thumbnails or moving slides, so the list mirrors the editor's own strip: it reads the strip's thumbnails (`aside button[data-slide-id]`, their labels and `aria-current`), copies their canvases whenever the editor repaints one (it resizes the canvas, which a MutationObserver sees), and sends opening and moving to the strip's own buttons (a click, Alt+Arrow), so every change takes the editor's path (undo, dirty state, order). The strip itself is hidden while the pane shows the list (PptxPane.css) and comes back when the pane is closed.
 * Used by: PptxPane.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useContextMenu } from '@frameer/components/ui/useContextMenu';
import { useOfficePaneStore } from '@/stores/officePaneStore';
import { MOD } from './menuKit';
import { PPTX_DOM, PPTX_MOVE_KEYS, type PptxStore } from '../boContract';

const THUMBS = PPTX_DOM.thumb;

interface Slide {
  id: string;
  label: string;
  current: boolean;
}

function readSlides(root: HTMLElement): Slide[] {
  return [...root.querySelectorAll<HTMLElement>(THUMBS)].map((thumb) => ({
    id: thumb.dataset.slideId ?? '',
    label: thumb.getAttribute('aria-label') ?? '',
    current: thumb.getAttribute('aria-current') === 'page',
  }));
}

function sameSlides(a: Slide[], b: Slide[]) {
  return a.length === b.length && a.every((slide, index) => slide.id === b[index]?.id && slide.label === b[index]?.label && slide.current === b[index]?.current);
}

function sourceOf(root: HTMLElement | null, id: string) {
  return root?.querySelector<HTMLElement>(`${THUMBS}[data-slide-id="${CSS.escape(id)}"]`) ?? null;
}

/** The slides of the editor's strip, and a counter that moves each time it repaints a thumbnail. */
function useStrip(rootRef: RefObject<HTMLElement | null>) {
  const [slides, setSlides] = useState<Slide[]>([]);
  const [paint, setPaint] = useState(0);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let frame = 0;
    const update = () => setSlides((old) => {
      const next = readSlides(root);
      return sameSlides(old, next) ? old : next;
    });
    update();
    const observer = new MutationObserver((records) => {
      update();
      // The editor sizes a thumbnail's canvas, then draws it: copy on the next frame.
      if (records.some((record) => record.target instanceof HTMLCanvasElement) && !frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          setPaint((count) => count + 1);
        });
      }
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-label', 'width', 'height'] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [rootRef]);
  return { slides, paint };
}

function Thumb({ rootRef, id, paint }: { rootRef: RefObject<HTMLElement | null>; id: string; paint: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const source = sourceOf(rootRef.current, id)?.querySelector('canvas');
    if (!canvas || !source || source.width === 0) return;
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext('2d')?.drawImage(source, 0, 0);
  }, [rootRef, id, paint]);
  return <canvas ref={ref} aria-hidden="true" className="block aspect-video w-full rounded-[var(--radius-thumb)] bg-[var(--paper)]" />;
}

interface ListProps {
  rootRef: RefObject<HTMLElement | null>;
  store: PptxStore | null;
  readOnly: boolean;
}

function SlideList({ rootRef, store, readOnly }: ListProps) {
  const { slides, paint } = useStrip(rootRef);
  const listRef = useRef<HTMLDivElement>(null);
  const open = useCallback((id: string) => sourceOf(rootRef.current, id)?.click(), [rootRef]);
  const move = useCallback(
    (id: string, by: -1 | 1) => {
      sourceOf(rootRef.current, id)?.dispatchEvent(new globalThis.KeyboardEvent('keydown', { ...PPTX_MOVE_KEYS[by < 0 ? 'earlier' : 'later'], bubbles: true, cancelable: true }));
    },
    [rootRef],
  );
  const current = slides.findIndex((slide) => slide.current);
  const run = useCallback((id: 'duplicateSlide' | 'deleteSlide') => void store?.execute(id, null), [store]);
  const menu = useContextMenu(
    () => {
      const slide = slides[current];
      if (readOnly || !slide) return [];
      return [
        { id: 'new', label: 'New slide', line: 'addpage', hint: `${MOD} M`, onClick: () => void store?.execute('insertSlide', {}) },
        { id: 'duplicate', label: 'Duplicate slide', line: 'copy', hint: `${MOD} D`, onClick: () => run('duplicateSlide') },
        { id: 'earlier', label: 'Move earlier', line: 'arrowup', hint: 'Alt ↑', disabled: current <= 0, divider: true, onClick: () => move(slide.id, -1) },
        { id: 'later', label: 'Move later', line: 'arrowdown', hint: 'Alt ↓', disabled: current >= slides.length - 1, onClick: () => move(slide.id, 1) },
        { id: 'delete', label: 'Delete slide', line: 'trash', hint: 'Del', variant: 'danger', disabled: slides.length <= 1, divider: true, onClick: () => run('deleteSlide') },
      ];
    },
    { label: 'Slide actions', disabled: readOnly },
  );

  // Keep the current slide in view, as the strip did.
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    menu.triggerProps.onKeyDown(event);
    if (event.defaultPrevented) return;
    const slide = slides[index];
    if (!slide) return;
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (by && event.altKey && !readOnly) {
      event.preventDefault();
      if (!slide.current) open(slide.id);
      move(slide.id, by);
    } else if (by) {
      event.preventDefault();
      const next = slides[index + by];
      if (!next) return;
      open(next.id);
      listRef.current?.querySelectorAll<HTMLElement>('button[data-slide]')[index + by]?.focus();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly && slides.length > 1) {
      event.preventDefault();
      if (!slide.current) open(slide.id);
      run('deleteSlide');
    }
  };

  return (
    <div ref={listRef} role="list" aria-label="Slides" data-testid="pptx-slide-list" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 pt-1">
      {slides.map((slide, index) => (
        <div key={slide.id} role="listitem" className="flex items-start gap-2">
          <span className={`w-4 flex-none pt-1 text-right text-xs tabular-nums ${slide.current ? 'font-semibold text-[var(--coral-ink)]' : 'text-[var(--ink-3)]'}`} aria-hidden="true">
            {index + 1}
          </span>
          <button
            type="button"
            data-slide={slide.id}
            aria-label={slide.label}
            aria-current={slide.current ? 'page' : undefined}
            onClick={() => open(slide.id)}
            onContextMenu={(event) => {
              open(slide.id);
              menu.triggerProps.onContextMenu(event);
            }}
            onKeyDown={(event) => onKeyDown(event, index)}
            onTouchStart={menu.triggerProps.onTouchStart}
            onTouchMove={menu.triggerProps.onTouchMove}
            onTouchEnd={menu.triggerProps.onTouchEnd}
            onTouchCancel={menu.triggerProps.onTouchCancel}
            onClickCapture={menu.triggerProps.onClickCapture}
            className={`min-w-0 flex-1 rounded-[var(--radius-thumb)] p-[3px] outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
              slide.current ? 'ring-2 ring-[var(--coral)]' : 'ring-1 ring-[var(--line)] hover:ring-[var(--line-2)]'
            }`}
          >
            <Thumb rootRef={rootRef} id={slide.id} paint={paint} />
          </button>
        </div>
      ))}
      {menu.menu}
    </div>
  );
}

/** Claims the section pane for the slides while the editor is open, and draws the list into it once the pane shows. */
export function PptxSlides({ rootRef, store, readOnly }: ListProps) {
  const target = useOfficePaneStore((s) => s.target);
  useEffect(() => {
    const { claim, release } = useOfficePaneStore.getState();
    claim({ title: 'Slides', add: readOnly ? undefined : { label: 'New slide', run: () => void store?.execute('insertSlide', {}) } });
    return release;
  }, [store, readOnly]);
  return target ? createPortal(<SlideList rootRef={rootRef} store={store} readOnly={readOnly} />, target) : null;
}
