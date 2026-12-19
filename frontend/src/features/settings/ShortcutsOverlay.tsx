/**
 * @file ShortcutsOverlay.tsx
 * @description The keyboard shortcuts over the current view, as `?` opens them: Frameer's dialog on the desktop and the bottom sheet on a phone, holding the same list as Settings, Keyboard shortcuts (`ShortcutsSheet`) and a link to that page. Escape, the close button or the scrim close it, and the focus goes back where it was (the dialog and the sheet both give it back).
 * Used by: LazyOverlays (lazy chunk, behind `uiStore.shortcutsOpen`).
 */
import { Link } from '@tanstack/react-router';
import { Modal } from '@frameer/components';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { useUIStore } from '@/stores/uiStore';
import { ShortcutsSheet } from './shortcuts';

const TITLE = 'Keyboard shortcuts';

function Body({ onClose }: { onClose: () => void }) {
  return (
    <>
      <ShortcutsSheet />
      <p className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--ink-2)]">
        <span>Shortcuts do nothing while you are typing in a field.</span>
        <Link to="/settings/$section" params={{ section: 'shortcuts' }} onClick={onClose} className="rounded font-medium text-[var(--coral-ink)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          All shortcuts in Settings
        </Link>
      </p>
    </>
  );
}

export function ShortcutsOverlay() {
  const phone = useIsMobile();
  const setOpen = useUIStore((s) => s.setShortcutsOpen);
  const close = () => setOpen(false);
  if (phone) {
    return (
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={close} label={TITLE} sheet header={<h2 className="text-base font-semibold">{TITLE}</h2>}>
        <Body onClose={close} />
      </FloatingPanel>
    );
  }
  return (
    <Modal isOpen onClose={close} title={TITLE} size="lg">
      {/* About 35 rows: the list scrolls inside the dialog instead of running off the window. */}
      <div className="max-h-[min(62vh,560px)] overflow-y-auto overscroll-contain pb-3">
        <Body onClose={close} />
      </div>
    </Modal>
  );
}
