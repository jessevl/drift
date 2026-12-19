/**
 * @file ToolRail.tsx
 * @description The editor's tools, always in view: a column of icon and label buttons beside the tool panel on desktop, a row of tabs at the foot of the sheet on phones. One tab stop; the arrow keys, Home and End move between tools; a dot marks a tool that holds changes; the tooltip names its key.
 * Used by: the photo editor (desktop panel and phone sheet).
 */
import { useRef, type KeyboardEvent } from 'react';
import { FOCUS } from './focus';
import { TOOLS, type ToolId } from './toolList';

interface ToolRailProps {
  active: ToolId;
  onSelect: (id: ToolId) => void;
  edited: (id: ToolId) => boolean;
  phone?: boolean;
}

export function ToolRail({ active, onSelect, edited, phone = false }: ToolRailProps) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = TOOLS.findIndex((t) => t.id === active);
    const back = phone ? 'ArrowLeft' : 'ArrowUp';
    const forward = phone ? 'ArrowRight' : 'ArrowDown';
    const next = event.key === back ? at - 1 : event.key === forward ? at + 1 : event.key === 'Home' ? 0 : event.key === 'End' ? TOOLS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const tool = TOOLS[(next + TOOLS.length) % TOOLS.length];
    if (!tool) return;
    onSelect(tool.id);
    list.current?.querySelector<HTMLElement>(`[data-tool="${tool.id}"]`)?.focus();
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Editing tools"
      aria-orientation={phone ? 'horizontal' : 'vertical'}
      onKeyDown={onKeyDown}
      className={phone ? 'grid flex-none grid-cols-8 gap-0.5 px-1 pt-1' : 'flex w-[76px] flex-none flex-col gap-1 overflow-y-auto border-r border-[var(--line)] p-2'}
    >
      {TOOLS.map(({ id, label, icon: Glyph, key }, i) => {
        const on = id === active;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tool-tab-${id}`}
            data-tool={id}
            aria-selected={on}
            aria-controls="tool-panel"
            tabIndex={on ? 0 : -1}
            title={`${label} (${key ? `${key} or ` : ''}${i + 1})`}
            onClick={() => onSelect(id)}
            className={`relative flex flex-none flex-col items-center justify-center gap-1 rounded-[12px] text-[11px] font-medium transition-colors duration-[var(--dur-instant)] ${FOCUS} ${
              phone ? 'h-[52px] min-w-0 text-[10.5px]' : 'h-[58px] w-full'
            } ${on ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'}`}
          >
            <Glyph className="h-5 w-5" aria-hidden="true" />
            {label}
            {edited(id) ? (
              <>
                <span className="sr-only">, edited</span>
                <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--ink)]" />
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
