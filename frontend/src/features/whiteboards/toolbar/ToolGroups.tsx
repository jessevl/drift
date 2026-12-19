/**
 * @file ToolGroups.tsx
 * @description The two shapes a tool takes in the phone dock: `ToolButton` (a tool with a button of its own) and `DropdownTool` (one button for the last used tool of a group and a caret that lists them all).
 *
 * Choosing a tool with the keyboard (Enter) hands focus back to the canvas, so the next key press draws.
 * Used by: the phone dock.
 */
import { useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { MenuEntry } from '@/items/ui/MenuList';
import { IconButton, MenuTrigger } from './parts';
import { currentEntry, rememberEntry, shownEntry, type ToolDef } from './toolModel';
import type { ToolbarState } from './toolbarState';
import { selectTool } from './toolActions';

export interface GroupProps {
  api: ExcalidrawImperativeAPI;
  state: ToolbarState;
  dark: boolean;
  /** Gives keyboard focus back to the canvas. */
  focusCanvas: () => void;
  /** The toolbar's own element, which finds the board a shortcut belongs to. */
  root: () => Element | null;
  /** The board's name without its extension. */
  boardName: string;
  size?: 'md' | 'lg';
}

/** A tool with a button of its own. */
export function ToolButton({ def, api, state, focusCanvas, size }: GroupProps & { def: ToolDef }) {
  return (
    <IconButton
      icon={def.icon}
      label={def.label}
      shortcut={def.key}
      size={size}
      pressed={currentEntry([def], state.tool, state.style.arrowType) !== undefined}
      onClick={(_, event) => {
        selectTool(api, def);
        // detail is 0 for a key press: hand the keyboard back to the canvas.
        if (event.detail === 0) focusCanvas();
      }}
    />
  );
}

/** Shapes or Arrow: one button that starts the last used tool of the group, and a caret that lists them all. */
export function DropdownTool({ name, entries, api, state, focusCanvas, size }: GroupProps & { name: string; entries: readonly ToolDef[] }) {
  const [lastUsed, setLastUsed] = useState<string | null>(null);
  const remembered = rememberEntry(entries, state.tool, state.style.arrowType, lastUsed);
  if (remembered !== lastUsed) setLastUsed(remembered);
  const shown = shownEntry(entries, state.tool, state.style.arrowType, lastUsed);
  const active = currentEntry(entries, state.tool, state.style.arrowType) !== undefined;
  const list: MenuEntry[] = entries.map((entry) => ({
    id: entry.id,
    label: entry.label,
    icon: <entry.icon className="h-4 w-4" aria-hidden="true" />,
    hint: entry.key,
    checked: active && shown.id === entry.id,
    onSelect: () => selectTool(api, entry),
  }));
  return (
    <>
      <IconButton
        icon={shown.icon}
        label={shown.label}
        shortcut={shown.key}
        size={size}
        pressed={active}
        onClick={(_, event) => {
          selectTool(api, shown);
          if (event.detail === 0) focusCanvas();
        }}
      />
      <MenuTrigger label={`${name} options`} face={null} entries={list} onChosen={focusCanvas} size={size} />
    </>
  );
}
