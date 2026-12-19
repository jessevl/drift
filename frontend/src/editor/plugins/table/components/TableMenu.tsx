/**
 * @file TableMenu.tsx
 * @description The frame of the table's row and column menus: a popover under its anchor on desktop (with a backdrop that closes it), a bottom sheet on a phone.
 * Used by: RowMenu, ColumnMenu and TableBlockOptions (TableMenuItem).
 */
/* eslint-disable react-hooks/refs -- floating-ui's setFloating is a callback ref; the rule reads the hook's refs object as a ref */
import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { Popover, MobileSheet } from '@frameer/components/ui';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { FloatingPortal } from '@floating-ui/react';
import { PluginMenuItem } from '@/editor/plugins/shared/PluginMenuItems';

/** floating-ui's refs and styles for the popover. */
export type MenuAnchor = {
  refs: { setFloating: (node: HTMLElement | null) => void };
  style: CSSProperties;
};

type Props = MenuAnchor & {
  /** Portal id, also what Escape-handling looks for to know a menu is open. */
  id: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
};

export function TableMenu({ id, title, onClose, refs, style, children }: Props) {
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <MobileSheet isOpen onClose={onClose} title={title}>
        {children}
      </MobileSheet>
    );
  }
  return (
    <FloatingPortal id={id}>
      <div className="fixed inset-0 z-[9998]" onClick={onClose} />
      <Popover ref={refs.setFloating} style={{ ...style, zIndex: 9999 }} width="auto" padding="sm" className="min-w-[200px] max-h-[400px] overflow-y-auto">
        {children}
      </Popover>
    </FloatingPortal>
  );
}

/** A menu row: icon, label, action. */
export function TableMenuItem({ icon: Icon, onClick, active, destructive, children }: { icon: ComponentType<{ className?: string }>; onClick: () => void; active?: boolean; destructive?: boolean; children: ReactNode }) {
  return (
    <PluginMenuItem onClick={onClick} active={active} destructive={destructive}>
      <Icon className="w-4 h-4 shrink-0" />
      {children}
    </PluginMenuItem>
  );
}
