/**
 * @file TaskDetailPane.tsx
 * @description A task in the side panel, as one scroll (no tabs): the priority circle with the title, the description, the property rows (List, Due, Time, Priority, Repeat, Tags), the subtasks with a small progress ring, the links and mentions, then the task's activity; at the bottom Delete (`--coral-ink`) and the quiet "Saved". It saves automatically; there are no Save or Cancel buttons.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/TaskDetailPane.tsx
 *
 * One body for the side panel and for the dialog used where there is no side panel. Text is saved after a pause
 * (`useTaskDraft`); the properties and subtasks are saved the moment they change.
 * Used by: the side panel's task view, the task edit dialog.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from '@/items/icons/lucide';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { revealTask, stepId, visibleTaskIds } from './taskStep';
import { useTasksStore } from '@/stores/tasksStore';
import { useQuietSheetFocus } from './useQuietSheetFocus';
import { useTaskChangesStore } from '@/stores/taskChangesStore';
import { SaveIndicator } from '@frameer/components/ui/SaveIndicator';
import { TaskActivity } from './TaskActivity';
import { SubtaskList } from './SubtaskList';
import { TaskLinks } from './TaskLinks';
import { TaskMentions } from './TaskMentions';
import { TaskProperties } from './properties/TaskProperties';
import { normalizePatch } from './taskPatch';
import type { Task } from './types';
import { ProgressRing } from './ui/ProgressRing';
import { TaskCheckbox } from './ui/TaskCheckbox';
import { useTaskDraft } from './useTaskDraft';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT18 } from '@/lib/stageScroll';
import { FORM_VALIDATION } from '@/lib/config';

interface TaskDetailPaneProps {
  task: Task;
  /** Called after the task is deleted (the panel clears its selection, the dialog closes). */
  onDeleted: () => void;
}

const KICKER = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';

function StepButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-35 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

/** A quiet line when somebody else saved the field being typed in: the reader chooses which text stays. */
function ChangedNotice({ who, what, onTheirs, onMine }: { who: string; what: string; onTheirs: () => void; onMine: () => void }) {
  const button = 'h-7 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  return (
    <div role="status" data-testid="task-conflict" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-[var(--paper-3)] px-3 py-2 text-[12.5px] text-[var(--ink-2)]">
      <span className="min-w-0 flex-1">{who} changed {what} while you were typing. It is not saved until you choose.</span>
      <button type="button" onClick={onTheirs} className={button}>
        Use theirs
      </button>
      <button type="button" onClick={onMine} className={button}>
        Keep mine
      </button>
    </div>
  );
}

export function TaskDetailPane({ task, onDeleted }: TaskDetailPaneProps) {
  useQuietSheetFocus();
  const { title, setTitle, description, setDescription, status, conflicts, takeTheirs, keepMine } = useTaskDraft(task);
  const who = useTaskChangesStore((s) => s.byTask[task.id]) ?? 'Someone';
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const subtasks = task.subtasks ?? [];
  const done = subtasks.filter((s) => s.completed).length;

  // The title grows with its text instead of scrolling.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [title]);

  // Previous and Next: the neighbours among the rows on screen (read when the panel draws, which it does whenever the open task changes).
  const ids = visibleTaskIds();
  const previous = stepId(ids, task.id, -1);
  const next = stepId(ids, task.id, 1);
  const go = (id: string | null) => {
    if (!id) return;
    openTaskInPanel(id);
    revealTask(id);
  };

  const update = (patch: Partial<Task>) => useTasksStore.getState().updateTask(task.id, normalizePatch(task, patch));

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="task-detail">
      <div {...stageScroll} className={`flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-[18px] pb-4 ${STAGE_SCROLL_PT18}`}>
        <div className="flex items-start gap-3">
          <TaskCheckbox
            completed={task.completed}
            priority={task.priority}
            size="lg"
            className="mt-1 [@media(pointer:coarse)]:-mt-[7px]"
            label={task.completed ? `Mark “${task.title}” not done` : `Complete “${task.title}”`}
            onChange={() => useTasksStore.getState().toggleComplete(task.id)}
          />
          <textarea
            ref={titleRef}
            aria-label="Task title"
            rows={1}
            value={title}
            maxLength={FORM_VALIDATION.TASK_TITLE_MAX_LENGTH}
            onChange={(event) => setTitle(event.target.value.replace(/\n/g, ' '))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            className="min-w-0 flex-1 resize-none overflow-hidden border-none bg-transparent p-0 text-[19px] font-[650] leading-[26px] tracking-[-0.015em] text-[var(--ink)] outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
        </div>

        {conflicts.title ? <ChangedNotice who={who} what="the title" onTheirs={() => takeTheirs('title')} onMine={() => keepMine('title')} /> : null}

        <textarea
          aria-label="Description"
          placeholder="Add a description"
          rows={2}
          value={description}
          maxLength={FORM_VALIDATION.TASK_DESCRIPTION_MAX_LENGTH}
          onChange={(event) => setDescription(event.target.value)}
          className="min-h-[40px] w-full resize-y [@media(pointer:coarse)]:resize-none border-none bg-transparent p-0 text-[13.5px] leading-5 text-[var(--ink-2)] outline-none placeholder:text-[var(--ink-3)] focus-visible:rounded focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />

        {conflicts.description ? <ChangedNotice who={who} what="the description" onTheirs={() => takeTheirs('description')} onMine={() => keepMine('description')} /> : null}

        <p className={`${KICKER} mt-1`}>Details</p>
        <TaskProperties values={task} onChange={update} />

        <div className="mt-1 flex items-center gap-2">
          <p className={`${KICKER} flex-1`}>Subtasks</p>
          {subtasks.length > 0 ? (
            <>
              <ProgressRing done={done} total={subtasks.length} size={18} stroke={3} />
              <span className="text-[12.5px] tabular-nums text-[var(--ink-2)]">
                {done} of {subtasks.length}
              </span>
            </>
          ) : null}
        </div>
        <SubtaskList subtasks={subtasks} onChange={(next) => update({ subtasks: next })} />

        <TaskLinks links={task.linkedItems} onChange={(next) => update({ linkedItems: next })} />

        <TaskMentions taskId={task.id} version={task.updated ?? ''} />

        <TaskActivity taskId={task.id} list={task.list} version={task.updated ?? ''} />
      </div>

      {/* In the phone sheet the pane is as tall as its form (the sheet scrolls it), so the foot sticks to the sheet's bottom on the shared bar material; in the side panel the pane fills the height and it simply sits at the foot. */}
      <div className="float-bar sticky bottom-0 z-10 flex flex-shrink-0 items-center gap-2 border-b-0 border-t border-[var(--line)] px-4 py-3.5">
        <button
          type="button"
          onClick={() => {
            useTasksStore.getState().deleteTask(task.id);
            onDeleted();
          }}
          className="flex h-11 items-center gap-2 rounded-full px-2.5 text-sm font-medium text-[var(--coral-ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          Delete
        </button>
        <span className="flex-1" />
        <div role="group" aria-label="Step through tasks" className="flex items-center">
          <StepButton label="Previous task" disabled={!previous} onClick={() => go(previous)}>
            <ChevronUp className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </StepButton>
          <StepButton label="Next task" disabled={!next} onClick={() => go(next)}>
            <ChevronDown className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </StepButton>
        </div>
        <SaveIndicator status={status} variant="check" idle="saved" labels={{ saving: 'Saving…' }} />
      </div>
    </div>
  );
}
