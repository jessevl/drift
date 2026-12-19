/**
 * @file taskUiStore.ts
 * @description The task UI that spans views: which task the side panel's Details tab shows (the highlighted row), the create dialog and what it starts with, and the edit dialog used where there is no side panel (a task opened from an embed), and the section manager.
 * Based on planneer@a73f6b2:frontend/src/stores/uiStore.ts (taskPaneTaskId, openTaskInContext, createTaskInContext)
 *
 * Tasks save as they are edited, so there is no unsaved state to guard. `openTaskInPanel` selects a task and opens the side panel on its Details tab.
 * Used by: the task rows, the Details tab, the task dialogs and the create button.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Priority } from '@/features/tasks/types';
import { useNavigationStore } from './navigationStore';
import { useTaskChangesStore } from './taskChangesStore';

/** What a new task starts with, taken from where it is made (a list, a date group, a board column). */
export interface CreateDefaults {
  list?: string;
  dueDate?: string;
  sectionId?: string;
  tag?: string;
  priority?: Priority;
}

interface TaskUiState {
  /** The task the Details tab shows. */
  selectedTaskId: string | null;
  /** The panel was opened from a list's activity line: it shows the activity only, without the "Select a task" prompt. Ends when a task is selected. */
  activityOnly: boolean;
  /** The activity sheet shows only this person's lines (opened from "Sam completed 6 today"); null shows everyone. */
  activityPerson: { id: string; name: string } | null;
  /** The create dialog is open when this is set. */
  create: CreateDefaults | null;
  /** The edit dialog is open when this is set. */
  editModalId: string | null;
  /** The list whose sections the section manager is editing. */
  sectionManagerList: string | null;

  selectTask: (id: string | null) => void;
  /** Opens the side panel on the open list's activity alone. */
  showActivity: (person?: { id: string; name: string }) => void;
  setActivityPerson: (person: { id: string; name: string } | null) => void;
  openCreate: (defaults?: CreateDefaults) => void;
  closeCreate: () => void;
  openEditModal: (id: string) => void;
  closeEditModal: () => void;
  openSectionManager: (listId: string) => void;
  closeSectionManager: () => void;
}

export const useTaskUiStore = create<TaskUiState>()(
  devtools(
    (set) => ({
      selectedTaskId: null,
      activityOnly: false,
      activityPerson: null,
      create: null,
      editModalId: null,
      sectionManagerList: null,

      selectTask: (selectedTaskId) => {
        // A task that is opened has been seen.
        if (selectedTaskId) useTaskChangesStore.getState().clearTask(selectedTaskId);
        set((s) => ({ selectedTaskId, activityOnly: selectedTaskId ? false : s.activityOnly }), false, 'selectTask');
      },
      setActivityPerson: (activityPerson) => set({ activityPerson }, false, 'setActivityPerson'),
      showActivity: (person) => {
        set({ selectedTaskId: null, activityOnly: true, activityPerson: person ?? null }, false, 'showActivity');
        useNavigationStore.getState().setSidePanelOpen(true);
      },
      openCreate: (defaults = {}) => set({ create: defaults }, false, 'openCreate'),
      closeCreate: () => set({ create: null }, false, 'closeCreate'),
      openEditModal: (editModalId) => set({ editModalId }, false, 'openEditModal'),
      closeEditModal: () => set({ editModalId: null }, false, 'closeEditModal'),
      openSectionManager: (sectionManagerList) => set({ sectionManagerList }, false, 'openSectionManager'),
      closeSectionManager: () => set({ sectionManagerList: null }, false, 'closeSectionManager'),
    }),
    { name: 'TaskUiStore' },
  ),
);

/** The phone shell (the kit's `PHONE_MAX`): there the panel is a bottom sheet and closing it is how a sheet ends, not a choice to hide a panel. */
const onPhone = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches;

/** Selects a task and shows it in the side panel, or in the edit dialog when the user closed the panel on purpose (never on a phone: closing the sheet dismissed the panel, and the second tap opened a centred card instead of the sheet). */
export function openTaskInPanel(id: string): void {
  const ui = useTaskUiStore.getState();
  ui.selectTask(id);
  const nav = useNavigationStore.getState();
  if (!nav.sidePanelOpen && nav.sidePanelDismissed && !onPhone()) {
    ui.openEditModal(id);
    return;
  }
  nav.setSidePanelOpen(true);
}
