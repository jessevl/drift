/**
 * @file RowHandle.tsx
 * @description The grip on a row's first cell that opens the row's menu, placed beside it. Editor-neutral: the editor says what
 * opening does first (put the caret in the row) and draws the menu.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/components/AdvancedTableRowDragButton.tsx
 * Used by: the first cell of each row in page-editor's table block.
 */
/* eslint-disable react-hooks/refs -- floating-ui's setFloating and setReference are callback refs; the rule reads the hook's refs object as a ref */
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { autoUpdate, flip, inline, offset, shift, useFloating } from '@floating-ui/react';
import { GripHorizontal } from '@/items/icons/lucide';
import type { MenuAnchor } from './TableMenu';

type Props = {
  /** Called as the menu opens. */
  onOpen?: () => void;
  /** The menu, with its close and the floating anchor. */
  renderMenu: (close: () => void, anchor: MenuAnchor) => ReactNode;
  /** Keeps the press from reaching the editor around the grip (one editor for the page: the caret and the keyboard stay). */
  holdFocus?: boolean;
};

const keepOut = (event: SyntheticEvent) => event.stopPropagation();

export function RowHandle({ onOpen, renderMenu, holdFocus = false }: Props) {
  const [isTableRowActionsOpen, setIsTableRowActionsOpen] = useState(false);

  const { refs, floatingStyles } = useFloating({
    placement: 'right-start',
    open: isTableRowActionsOpen,
    onOpenChange: setIsTableRowActionsOpen,
    middleware: [inline(), flip(), shift(), offset(10)],
    whileElementsMounted: autoUpdate,
  });

  const onClick = (event: SyntheticEvent) => {
    if (holdFocus) event.stopPropagation();
    onOpen?.();
    setIsTableRowActionsOpen(true);
  };

  return (
    <>
      {isTableRowActionsOpen && renderMenu(() => setIsTableRowActionsOpen(false), { refs, style: floatingStyles })}
      <button
        ref={refs.setReference}
        type="button"
        aria-label="Row options"
        onClick={onClick}
        onMouseDown={holdFocus ? (event) => { event.preventDefault(); event.stopPropagation(); } : undefined}
        onPointerDown={holdFocus ? keepOut : undefined}
        contentEditable={false}
        className="yoopta-table-row-button"
        style={isTableRowActionsOpen ? { opacity: 1 } : undefined}
      >
        <GripHorizontal className="yoopta-table-drag-icon" />
      </button>
    </>
  );
}
