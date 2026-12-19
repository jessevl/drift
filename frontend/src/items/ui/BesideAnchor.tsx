/**
 * @file BesideAnchor.tsx
 * @description Puts a popover beside its trigger (to the right) in a portal on document.body. The rail scrolls (`overflow-y: auto`), which clips an absolutely positioned child, and the side panel next to it paints over anything left inside the rail's stacking context; rendering at the body escapes both.
 * Used by: the workspace switcher and the account menu in the rail.
 */
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;
const MARGIN = 8;

interface BesideAnchorProps {
  /** The trigger's wrapper; the popover opens beside its box. */
  anchor: RefObject<HTMLElement | null>;
  /** The popover's own element, so the owner's click-outside check can treat it as inside. */
  panelRef?: RefObject<HTMLDivElement | null>;
  /** `top` lines up the popover's top edge with the trigger, `bottom` its bottom edge (for a trigger at the foot of the rail). */
  align: 'top' | 'bottom';
  children: ReactNode;
}

export function BesideAnchor({ anchor, panelRef, align, children }: BesideAnchorProps) {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const ref = panelRef ?? ownRef;

  // Written straight to the element before paint: a state round-trip here would render twice for a value only layout knows.
  useLayoutEffect(() => {
    const panel = ref.current;
    const rect = anchor.current?.getBoundingClientRect();
    if (!panel || !rect) return;
    panel.style.left = `${rect.right + GAP}px`;
    if (align === 'top') panel.style.top = `${Math.max(MARGIN, rect.top)}px`;
    else panel.style.bottom = `${Math.max(MARGIN, window.innerHeight - rect.bottom)}px`;
  }, [anchor, align, ref]);

  return createPortal(
    <div ref={ref} style={align === 'top' ? { left: -9999, top: 0 } : { left: -9999, bottom: 0 }} className="fixed z-50">
      {children}
    </div>,
    document.body,
  );
}
