/**
 * @file AiMenuButton.tsx
 * @description The AI button of the selection toolbar and the phone's format bar: the AI mark (spark and "AI" on the AI tint), opening the AI panel (rewrites, Translate, Turn into, Summarize) under itself for what is chosen (on a phone, the block at the caret when nothing is). It keeps the page's selection: a press never takes the focus from the page. Pressed again, it closes the menu.
 * Used by: page-editor's format bar.
 */
import { toastError } from '@frameer/components';
import { AiSpark } from '@frameer/components/ui/ai';
import { useAiPageStore } from '@/stores/aiPageStore';
import type { AiPageHost } from './aiHost';
import { openAiMenu } from './openAiMenu';

interface Props {
  /** The page's editor, as the AI menu sees it (aiHost). */
  host: AiPageHost;
  /** The phone's form: a 44 px target, the menu as a sheet, the caret's block when nothing is chosen. */
  phone?: boolean;
  /** Called when the menu opens (the phone's styles popover closes then). */
  onOpen?: () => void;
}

export function AiMenuButton({ host, phone = false, onOpen }: Props) {
  const open = useAiPageStore((s) => s.menu !== null);
  const toggle = (button: HTMLElement) => {
    if (open) {
      useAiPageStore.getState().closeMenu();
      return;
    }
    const rect = button.getBoundingClientRect();
    if (openAiMenu(host, phone, { left: rect.left, top: rect.bottom + 6 })) onOpen?.();
    else toastError('Select text to rewrite with AI');
  };
  return (
    <button
      type="button"
      data-ai-menu-button=""
      aria-label="AI"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-keyshortcuts="Control+J Meta+J"
      title="AI (Ctrl+J)"
      onMouseDown={(event) => {
        // The page keeps its selection and its focus (the phone its keyboard).
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.stopPropagation();
        toggle(event.currentTarget);
      }}
      className={`flex flex-none items-center gap-1 rounded-full bg-[var(--ai-fill)] font-semibold text-[var(--ai)] outline-none transition-colors hover:brightness-[0.97] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${phone ? 'h-11 px-3.5 text-[14px]' : 'h-8 px-2.5 text-[13px]'}`}
    >
      <AiSpark size={phone ? 16 : 14} />
      <span aria-hidden="true">AI</span>
    </button>
  );
}
