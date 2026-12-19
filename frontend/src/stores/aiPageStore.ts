/**
 * @file aiPageStore.ts
 * @description What a page asked Compass for: the AI panel (open over a selection, or over the page above a "/" line, at a place on the screen) and the action it asked for (a rewrite, a translation, key points, continued text, a list, to-dos or a table, and the text blocks it works on). The selection toolbar, the phone's format bar and the menu's key (Ctrl+J) open the menu or a request; the page's AI panel shows them and closes them. One at a time: a new request replaces the open one.
 * Used by: page-editor's format bar and phone bar, AiPagePanel.
 */
import { create } from 'zustand';
import type { AiActionId } from '@/editor/ai/menus/aiActions';
import type { RewriteTarget } from '@/editor/ai/rewriteTarget';

/** `keyboard`: asked from the keyboard, so the panel takes the focus (a phone keeps it in the page, with its keyboard). */
export interface AiPageRequest {
  mode: AiActionId;
  /** Translate's language. */
  to?: string;
  /** The "/" line the result lands on (the page actions). */
  at?: string;
  target: RewriteTarget;
  keyboard: boolean;
  key: number;
}

/** The menu: the selection as it was when it opened, and where it shows (below `top`, from `left`). */
export interface AiMenu {
  target: RewriteTarget;
  /** What the panel lists: the block actions (default), or the page actions of the "/" line `at`. */
  scope?: 'block' | 'page';
  at?: string;
  left: number;
  top: number;
}

interface AiPageState {
  menu: AiMenu | null;
  request: AiPageRequest | null;
  openMenu: (menu: AiMenu) => void;
  closeMenu: () => void;
  open: (request: Omit<AiPageRequest, 'key'>) => void;
  close: () => void;
}

let next = 0;

export const useAiPageStore = create<AiPageState>()((set) => ({
  menu: null,
  request: null,
  openMenu: (menu) => set({ menu }),
  closeMenu: () => set({ menu: null }),
  open: (request) => set({ menu: null, request: { ...request, key: ++next } }),
  close: () => set({ request: null }),
}));
