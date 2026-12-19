/**
 * @file ToolFlyout.tsx
 * @description A dock button that holds a group of tools (Shapes, Arrows and lines, Draw). The button draws the tool of the group used last (the group's own drawing before any was used) with a corner mark; a click opens a flyout beside the dock with each tool and its key under it. A tool's own key still picks it directly. The flyout moves with Left and Right and closes on Escape.
 *
 * Choosing a tool with the keyboard hands the keyboard back to the canvas, so the next key press draws.
 * Used by: ToolDock.
 */
import { useState, type KeyboardEvent } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { LineIcon } from '@frameer/icons/LineIcon';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import type { PanelAnchor } from '@/items/ui/anchor';
import { DockButton, ToolFace } from './DockButton';
import { focusRing } from './styles';
import { selectTool } from './toolActions';
import { currentEntry, rememberEntry, type ToolGroup } from './toolModel';
import type { ToolbarState } from './toolbarState';

interface ToolFlyoutProps {
  group: ToolGroup;
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  focusCanvas: () => void;
}

/** Moves focus between the tools of the flyout with Left and Right. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
  const at = items.findIndex((item) => item === document.activeElement);
  const next = items[(at + (event.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

export function ToolFlyout({ group, api, state, focusCanvas }: ToolFlyoutProps) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const [lastUsed, setLastUsed] = useState<string | null>(null);
  const remembered = rememberEntry(group.entries, state.tool, state.style.arrowType, lastUsed);
  if (remembered !== lastUsed) setLastUsed(remembered);
  const current = currentEntry(group.entries, state.tool, state.style.arrowType);
  const shown = current ?? group.entries.find((entry) => entry.id === lastUsed);

  return (
    <>
      <DockButton
        group
        expanded={anchor !== null}
        face={shown ? <ToolFace def={shown} /> : <LineIcon name={group.line} size={20} inherit />}
        label={group.name}
        shortcut={shown?.key}
        pressed={current !== undefined}
        onClick={(event) => {
          if (anchor) {
            setAnchor(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          // Beside the dock, level with the button.
          setAnchor({ x: rect.right + 10, y: rect.top - 6, rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } });
        }}
      />
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label={group.name} role="menu" className="!min-w-0 !p-1.5">
          <div className="flex gap-0.5" onKeyDown={moveFocus}>
            {group.entries.map((entry) => (
              <div key={entry.id} className="flex flex-col items-center">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={current?.id === entry.id}
                  aria-label={entry.label}
                  title={entry.key ? `${entry.label} (${entry.key})` : entry.label}
                  onClick={(event) => {
                    selectTool(api, entry);
                    setAnchor(null);
                    // detail is 0 for a key press: hand the keyboard back to the canvas once the panel has given focus back.
                    if (event.detail === 0) window.setTimeout(focusCanvas, 0);
                  }}
                  className={`flex h-11 w-11 items-center justify-center rounded-[var(--radius-tab)] ${focusRing} ${current?.id === entry.id ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'}`}
                >
                  <ToolFace def={entry} size={22} />
                </button>
                <span aria-hidden="true" className="mt-0.5 h-3 text-[10.5px] leading-3 text-[var(--ink-2)]">{entry.key ?? 'Elbow'}</span>
              </div>
            ))}
          </div>
        </FloatingPanel>
      ) : null}
    </>
  );
}
