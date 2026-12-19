/**
 * @file ToolRow.tsx
 * @description The editors' tool row: one line of tools, left aligned like a document app's, under Drift's docked bar and on its material. When the stage is too narrow for all of them, tools leave the row (those marked to go first, then from the end) and become entries of a "More tools" menu at its end, under "Joins the row when there is room" (each tool says what it becomes there); a separator never ends the row. The menu's own tools (Find, Zoom, Page setup…) follow them. Widths are measured once a tool has been shown and kept, so hidden tools are counted without showing them again.
 * Used by: the format tool rows (DocxTools, XlsxTools, PptxTools).
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MenuEntry } from './menuKit';
import { ToolMenu, ToolSeparator } from './parts';
import { ToolRowContext } from './toolRowContext';
import { fitTools, type ToolItem } from './toolItem';


interface ToolRowProps {
  label: string;
  items: ToolItem[];
  /** Hands the focus back to the document after a tool ran. */
  refocus: () => void;
  /** Tools that stay at the row's end whatever its width (a mode switch); drawn after More. */
  trailing?: ReactNode;
  /** The More menu's own entries, after the tools that left the row. */
  more?: MenuEntry[];
}

/** Room the More button takes (its width and the gap before it). */
const MORE_WIDTH = 46;

export function ToolRow({ label, items, refocus, trailing, more = [] }: ToolRowProps) {
  const row = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());

  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      for (const child of Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-tool]'))) {
        if (child.style.display !== 'none') widths.current.set(child.dataset.tool ?? '', child.getBoundingClientRect().width + 2);
      }
      const end = element.querySelector<HTMLElement>(':scope > [data-tool-end]');
      const room = element.clientWidth - 20 - (end ? end.getBoundingClientRect().width + 8 : 0);
      const next = fitTools(items, (id) => widths.current.get(id) ?? 0, room, MORE_WIDTH);
      setHidden((now) => (now.size === next.size && [...next].every((id) => now.has(id)) ? now : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [items]);

  const moreItems = useMemo(() => {
    const out: MenuEntry[] = [];
    let rule = false;
    for (const item of items) {
      if (item.separator) {
        rule = out.length > 0;
        continue;
      }
      if (!hidden.has(item.id)) continue;
      for (const [i, entry] of (item.more ?? []).entries()) {
        out.push(i === 0 && rule ? { ...entry, divider: true } : entry);
        rule = false;
      }
    }
    const first = out[0];
    if (first) out[0] = { ...first, heading: 'Joins the row when there is room', divider: false };
    return [...out, ...more.map((entry, i) => (i === 0 && out.length > 0 ? { ...entry, divider: true } : entry))];
  }, [items, hidden, more]);

  return (
    <ToolRowContext.Provider value={{ refocus }}>
      <div
        ref={row}
        role="toolbar"
        aria-label={label}
        data-testid="office-tool-row"
        className="flex h-12 min-w-0 flex-1 items-center gap-0.5 overflow-hidden whitespace-nowrap px-2.5"
      >
        {items.map((item) => (
          <span key={item.id} data-tool={item.id} className="flex flex-none items-center" style={hidden.has(item.id) ? { display: 'none' } : undefined}>
            {item.separator ? <ToolSeparator /> : item.node}
          </span>
        ))}
        {moreItems.length > 0 ? <ToolMenu label="More tools" icon="more" bare panelClass="w-[292px]" entries={() => moreItems} /> : null}
        {trailing ? (
          <span data-tool-end="" className="ml-auto flex flex-none items-center gap-1 pl-2">
            {trailing}
          </span>
        ) : null}
      </div>
    </ToolRowContext.Provider>
  );
}
