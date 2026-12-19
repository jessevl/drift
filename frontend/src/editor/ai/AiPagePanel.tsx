/**
 * @file AiPagePanel.tsx
 * @description Where a page shows its AI menu and what it asked Compass for. The menu opens from the selection toolbar's AI button, the AI button this panel floats above Drift's own selection across blocks (Shift+click, Ctrl+Shift+End: Yoopta's toolbar does not see it), the phone format bar's AI button, or Ctrl+J (Cmd+J) over the selection (the block at the caret when nothing is chosen); picking a rewrite opens the panel: a card floating over the foot of the page (above the phone's format bar and keyboard), so the page stays in view. Escape or the close button closes it. A rewrite goes into the page only on "Use this" (a summary on "Add below"), as one Undo step, and only if the chosen blocks still read as they did when asked; otherwise the panel says the text changed.
 * Works on the page's editor through its AI host (aiHost): rendered by page-editor's PageSurface.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { useIsMobile } from '@frameer/shell/useShellMode';
import type { AiResult } from '@/api/compassApi';
import { useKeyboardInset } from '@/app/useKeyboardInset';
import { isAiMenuKey } from '@/editor/ai/aiMenuKey';
import { X } from '@/items/icons/lucide';
import { useAiPageStore } from '@/stores/aiPageStore';
import { useAiFeature } from '@/stores/compassStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import type { AiPageHost } from './aiHost';
import { AiMenuButton } from './AiMenuButton';
import { AiRewriteMenu } from './AiRewriteMenu';
import { RewriteReview } from './RewriteReview';
import { openAiMenu } from './openAiMenu';
import { AI_ACTIONS, blockSections, PAGE_LABELS, PAGE_SECTIONS, type AiActionId, type AiMenuSection } from './menus/aiActions';
import { canLand, landResult } from './menus/aiLand';
import { startAi } from './menus/startAi';

export function AiPagePanel({ host }: { host: AiPageHost }) {
  const menu = useAiPageStore((s) => s.menu);
  const request = useAiPageStore((s) => s.request);
  const { open, close, closeMenu } = useAiPageStore.getState();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const available = useAiFeature('rewrite');
  const isMobile = useIsMobile();
  const { bottomInset } = useKeyboardInset();
  // Where the focus was when the menu opened: Escape gives it back there (the page, with its selection).
  const returnFocus = useRef<HTMLElement | null>(null);
  // Where the AI button floats while Drift's own selection across blocks is on: above its first block.
  const [rangeButton, setRangeButton] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const { watchRange, rangeStart } = host;
    if (!available || host.readOnly() || !watchRange || !rangeStart) return;
    const place = () => {
      const rect = rangeStart()?.getBoundingClientRect();
      setRangeButton(rect ? { left: rect.left, top: Math.max(8, rect.top - 44) } : null);
    };
    const stop = watchRange(place);
    window.addEventListener('scroll', place, { capture: true, passive: true });
    return () => {
      stop();
      window.removeEventListener('scroll', place, true);
    };
  }, [available, host]);

  useEffect(() => {
    if (!request) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [request, close]);

  // Ctrl+J (Cmd+J) opens the menu over the selection, wherever it is in the page.
  useEffect(() => {
    if (!available || host.readOnly()) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isAiMenuKey(event) || event.defaultPrevented) return;
      const active = document.activeElement;
      if (!(active && host.root()?.contains(active))) return;
      event.preventDefault();
      event.stopPropagation();
      returnFocus.current = active instanceof HTMLElement ? active : null;
      if (!openAiMenu(host, true)) toastError('Select text to rewrite with AI');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [available, host]);

  // The menu and a request belong to the page they were made on.
  useEffect(
    () => () => {
      close();
      closeMenu();
    },
    [close, closeMenu],
  );

  const onCloseMenu = useCallback(
    (refocus: boolean) => {
      closeMenu();
      // Opened from the AI button, which never takes the focus: the page gets it back (the page is focusable as a whole).
      if (refocus) (returnFocus.current ?? host.root())?.focus({ preventScroll: true });
      returnFocus.current = null;
    },
    [closeMenu, host],
  );

  const pick = (mode: AiActionId, keyboard: boolean, to?: string) => {
    if (!menu) return;
    returnFocus.current = null;
    if (!startAi(host, { mode, target: menu.target, ...(to ? { to } : {}), ...(menu.at ? { at: menu.at } : {}), keyboard })) onCloseMenu(true);
  };

  const accept = (result: AiResult) => {
    if (!request) return;
    if (!landResult(host, request.mode, request.target, result, request.at)) {
      toastError('The text changed since: choose it again to rewrite it');
      return;
    }
    const { lands, feature } = AI_ACTIONS[request.mode];
    toastSuccess(request.at ? 'Added' : lands === 'insert' ? 'Added below' : feature === 'translate' ? 'Translated' : feature === 'reshape' ? 'Replaced' : 'Rewritten');
    close();
  };

  // What this page's editor can write (an editor without new blocks keeps the rewrites).
  const landable = (sections: readonly AiMenuSection[], fromLine: boolean) => sections.map((section) => ({ ...section, ids: section.ids.filter((id) => canLand(host, id, fromLine)) }));

  const closeButton = (
    <button type="button" aria-label="Close" title="Close" onClick={close} className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  return (
    <>
      {rangeButton && available && !menu ? (
        <div data-keeps-range="" contentEditable={false} onMouseDown={(event) => event.stopPropagation()} className="float-surface fixed z-[60] rounded-full p-1" style={rangeButton}>
          <AiMenuButton host={host} />
        </div>
      ) : null}
      {menu && available ? <AiRewriteMenu left={menu.left} top={menu.top} autoFocus={!isMobile} onPick={pick} onClose={onCloseMenu}
          {...(menu.scope === 'page' ? { title: 'Write with AI', sections: landable(PAGE_SECTIONS, true), labels: PAGE_LABELS } : { title: 'AI', sections: landable(blockSections(menu.target.parts.length), false) })}
        /> : null}
      {request && workspace ? (
        <div
          data-testid="ai-page-panel"
          data-keeps-range=""
          // Not part of the page: a press inside must not move the caret or start a block selection.
          onMouseDown={(event) => event.stopPropagation()}
          contentEditable={false}
          className="fixed left-1/2 z-[61] w-[min(34rem,calc(100vw-24px))] -translate-x-1/2"
          style={{ bottom: `calc(${bottomInset}px + env(safe-area-inset-bottom) + 72px)` }}
        >
          <div className="float-surface max-h-[50vh] overflow-y-auto rounded-[var(--radius-card)]">
            <RewriteReview
              key={request.key}
              workspace={workspace}
              mode={request.mode}
              target={request.target}
              {...(request.to ? { to: request.to } : {})}
              here={request.at !== undefined}
              autoFocus={request.keyboard}
              tools={closeButton}
              onAccept={accept}
              onRetry={() => open({ ...request })}
              onClose={close}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
