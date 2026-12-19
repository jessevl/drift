/**
 * @file SlashMenu.tsx
 * @description The slash menu of the page: the panel (SlashList: one 300 px list at the caret,
 * groups while nothing is typed, the typed letters in coral, above the keyboard on a phone) over this editor's slash state
 * (slashController), with the AI's "Write with AI…" last in its own group, on the AI tint (useAiSlashEntries). The arrow keys move the highlight (wrapping), Enter inserts it (also Enter from a phone keyboard, through the
 * editor's `insertBreak`), Escape closes the menu and keeps the typed text, and a press outside the menu and the page closes it.
 * A click inserts the row; the press never takes the focus from the page, so a phone keyboard stays up.
 * Used by: PageChrome.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { AiSpark } from '@frameer/components/ui/ai';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { useAiSlashEntries } from '@/editor/ai/menus/useAiSlashEntries';
import { SLASH_TINT } from '@/editor/plugins/editor-ui/slashGroups';
import { SlashFrame, SlashList, type SlashRow } from '@/editor/plugins/editor-ui/SlashList';
import { SlashIcon } from './SlashIcon';
import { aiSlashEntries, slashOf } from './slashController';

export function SlashMenu({ editor, ai }: { editor: Editor; ai: AiPageHost }) {
  const slash = slashOf(editor);
  const state = useSyncExternalStore(slash.subscribe, slash.get);
  const open = state !== null;
  // "Write with AI…" while Compass offers it.
  const aiEntries = useAiSlashEntries(ai);
  useEffect(() => {
    slash.setExtra(aiSlashEntries(aiEntries));
    return () => slash.setExtra([]);
  }, [slash, aiEntries]);

  // A press outside the menu and the page closes it (one inside the page moves the caret, which closes it when it leaves the "/query").
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      const page = (() => {
        try {
          return ReactEditor.toDOMNode(editor as ReactEditor, editor);
        } catch {
          return null;
        }
      })();
      if (target && (page?.contains(target) || (target instanceof Element && target.closest('[data-testid="slash-frame"]')))) return;
      slash.close();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, editor, slash]);

  const rows = useMemo<SlashRow[]>(
    () =>
      (state?.items ?? []).map((item) => ({
        id: item.key,
        title: item.title,
        icon: item.ai ? <AiSpark size={16} /> : <SlashIcon icon={item.icon} />,
        description: item.description,
        group: item.group,
        matched: item.match.positions,
        shortcut: item.shortcut,
        tint: SLASH_TINT[item.type],
        ...(item.ai ? { ai: true } : {}),
      })),
    [state?.items],
  );

  if (!state) return null;
  return (
    <SlashFrame open search={state.query}>
      <div className="float-surface float-sheet flex max-h-[min(420px,calc(100vh-24px))] w-[300px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[var(--radius-list)] p-0 text-[var(--ink)]">
        <SlashList rows={rows} selectedIndex={state.selected} search={state.query} onHover={(index) => slash.select(index)} onChoose={(index) => slash.choose(index)} />
      </div>
    </SlashFrame>
  );
}
