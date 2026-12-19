/**
 * @file AiRewriteMenu.tsx
 * @description The AI panel: the AI actions in sections under the AI mark's spark. Over chosen blocks: "Rewrite this block" (or "Rewrite N
 * blocks": Fix spelling and grammar, Shorter, Simpler, More formal, More casual, Translate ▸), "Turn into" (List, To-dos, Table) and "Add below" (Summarize);
 * from "/": "From the page above" (Continue writing, Summarize the page above, Key points). An action whose Compass task is missing does not show, nor does
 * a section left empty. Translate opens its languages in place (Back returns). Opens with the focus on its first item (on a desktop); the arrows, Home and End
 * move, Enter or a click picks, Escape or a press outside closes and gives the focus back to the page. On a phone (below 768 px) it is a sheet at the foot of
 * the screen whose actions are a grid of three 68 px icon tiles a row, under their section's name. A press inside keeps the page's selection (`data-keeps-range`).
 * Used by: AiPagePanel.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AiSpark } from '@frameer/components/ui/ai';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useKeyboardInset } from '@/app/useKeyboardInset';
import { ChevronLeft, ChevronRight } from '@/items/icons/lucide';
import { aiAllowed, useCompassStore } from '@/stores/compassStore';
import { AI_ACTIONS, TRANSLATE_TO, type AiActionId, type AiMenuSection } from './menus/aiActions';

interface Props {
  left: number;
  top: number;
  /** Take the focus (the first item); a phone keeps it in the page, so its keyboard stays. */
  autoFocus: boolean;
  onPick: (mode: AiActionId, keyboard: boolean, to?: string) => void;
  onClose: (refocus: boolean) => void;
  title: string;
  sections: readonly AiMenuSection[];
  /** Words in place of the actions' own (the page actions). */
  labels?: Partial<Record<AiActionId, string>>;
}

const WIDTH = 264;
const ROW = 'flex h-11 items-center gap-2.5 rounded-[var(--radius-tab)] px-2.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] md:h-9';
const HEADING = 'px-2.5 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

export function AiRewriteMenu({ left, top, autoFocus, onPick, onClose, title, sections, labels = {} }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const { bottomInset } = useKeyboardInset();
  const features = useCompassStore((s) => s.features);
  const hideAi = useCompassStore((s) => s.hideAi);
  const [languages, setLanguages] = useState(false);

  useEffect(() => {
    if (autoFocus) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [autoFocus, languages]);

  // On a desktop the panel stays on the screen: measured before it paints, it moves up by what it would hang below the window.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el || isMobile) return;
    el.style.top = `${Math.max(8, Math.min(top, window.innerHeight - el.offsetHeight - 8))}px`;
  });

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      // The AI buttons toggle the panel themselves.
      if (event.target instanceof Element && event.target.closest('[data-ai-menu-button]')) return;
      onClose(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [onClose]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (index: number) => items[(index + items.length) % items.length]?.focus();
    if (event.key === 'ArrowDown' || (isMobile && event.key === 'ArrowRight')) go(at + 1);
    else if (event.key === 'ArrowUp' || (isMobile && event.key === 'ArrowLeft')) go(at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(items.length - 1);
    else if (event.key === 'Escape' && languages) setLanguages(false);
    else if (event.key === 'Escape' || event.key === 'Tab') onClose(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const shown = sections
    .map((section) => ({ ...section, ids: section.ids.filter((id) => aiAllowed({ features, hideAi }, AI_ACTIONS[id].feature)) }))
    .filter((section) => section.ids.length > 0);
  const place: React.CSSProperties = isMobile
    ? { left: 8, right: 8, bottom: `calc(${bottomInset}px + env(safe-area-inset-bottom) + 64px)` }
    : { left: Math.max(8, Math.min(left, window.innerWidth - WIDTH - 8)), top, width: WIDTH };
  // A click from the keyboard (Enter, Space) has no pointer detail.
  const pick = (id: AiActionId, keyboard: boolean) => (id === 'translate' ? setLanguages(true) : onPick(id, keyboard));

  let body: React.ReactNode;
  if (languages) {
    body = (
      <div role="group" aria-label="Translate to">
        <button type="button" role="menuitem" tabIndex={-1} onClick={() => setLanguages(false)} className={`${ROW} w-full text-[var(--ink-2)]`}>
          <ChevronLeft className="h-4 w-4 flex-none" aria-hidden="true" />
          Translate to
        </button>
        {TRANSLATE_TO.map(({ code, label }) => (
          <button key={code} type="button" role="menuitem" tabIndex={-1} onClick={(event) => onPick('translate', event.detail === 0, code)} className={`${ROW} w-full`}>
            <span aria-hidden="true" className="w-4 flex-none text-center font-mono text-[11px] uppercase text-[var(--ink-2)]">
              {code}
            </span>
            {label}
          </button>
        ))}
      </div>
    );
  } else {
    body = shown.map((section, s) => (
      <div key={section.title} role="group" aria-label={section.title} className={s > 0 ? 'mt-1 border-t border-[var(--line)] pt-1' : ''}>
        <div className={HEADING} aria-hidden="true">
          {section.title}
        </div>
        {isMobile ? (
          <div className="grid grid-cols-3 gap-1.5 p-1">
            {section.ids.map((id) => {
              const { short, label, Icon } = AI_ACTIONS[id];
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  aria-label={labels[id] ?? label}
                  tabIndex={-1}
                  onClick={(event) => pick(id, event.detail === 0)}
                  className="flex h-[68px] flex-col items-center justify-center gap-1.5 rounded-[var(--radius-tab)] bg-[var(--paper-3)] px-1 text-center text-[13px] leading-tight text-[var(--ink)] outline-none active:brightness-95 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                >
                  <Icon className="h-5 w-5 text-[var(--ink-2)]" aria-hidden="true" />
                  {short}
                </button>
              );
            })}
          </div>
        ) : (
          section.ids.map((id) => {
            const { label, Icon } = AI_ACTIONS[id];
            return (
              <button key={id} type="button" role="menuitem" tabIndex={-1} onClick={(event) => pick(id, event.detail === 0)} className={`${ROW} w-full`}>
                <Icon className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" />
                <span className="flex-1">{labels[id] ?? label}</span>
                {id === 'translate' ? <ChevronRight className="h-4 w-4 flex-none text-[var(--ink-3)]" aria-hidden="true" /> : null}
              </button>
            );
          })
        )}
      </div>
    ));
  }

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={title}
      data-keeps-range=""
      data-testid="ai-rewrite-menu"
      contentEditable={false}
      // Not part of the page: a press inside must not move the caret, end the selection or start a block selection.
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={onKeyDown}
      className="float-surface fixed z-[62] flex select-none max-h-[min(480px,calc(100vh-24px))] flex-col overflow-y-auto rounded-[var(--radius-card)] p-1"
      style={place}
    >
      <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-[12px] font-semibold text-[var(--ai)]" aria-hidden="true">
        <AiSpark size={13} />
        {title}
      </div>
      {body}
    </div>
  );
}
