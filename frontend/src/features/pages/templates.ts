/**
 * @file templates.ts
 * @description The starter templates of the Pages landing: a blank page and a few outlines (meeting notes, project plan, weekly review), each as the block document a new page starts with.
 * Based on planneer@a73f6b2:frontend/src/views/PagesView.tsx (the template strip)
 *
 * Used by: PagesLanding, the journal (a day's page starts from the journal outline).
 */
import { generateId } from '@/api';

type BlockKind = 'Paragraph' | 'HeadingOne' | 'HeadingTwo' | 'BulletedList' | 'TodoList' | 'Blockquote';

interface Line {
  kind: BlockKind;
  text: string;
}

const ELEMENT: Record<BlockKind, string> = { Paragraph: 'paragraph', HeadingOne: 'heading-one', HeadingTwo: 'heading-two', BulletedList: 'bulleted-list', TodoList: 'todo-list', Blockquote: 'blockquote' };

/** A page document (the block map the editor stores) from a list of lines. */
export function documentOf(lines: readonly Line[]): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  const all: Line[] = lines.length > 0 ? [...lines] : [{ kind: 'Paragraph', text: '' }];
  all.forEach((line, order) => {
    const id = generateId();
    doc[id] = {
      id,
      type: line.kind,
      meta: { order, depth: 0 },
      value: [{ id: generateId(), type: ELEMENT[line.kind], children: [{ text: line.text }], props: line.kind === 'TodoList' ? { nodeType: 'block', checked: false } : { nodeType: 'block' } }],
    };
  });
  return doc;
}

export interface PageTemplate {
  id: string;
  name: string;
  description: string;
  /** The name a page made from it starts with. */
  title: string;
  lines: readonly Line[];
}

export const PAGE_TEMPLATES: readonly PageTemplate[] = [
  { id: 'blank', name: 'Blank page', description: 'Start from nothing', title: 'Untitled', lines: [] },
  {
    id: 'meeting',
    name: 'Meeting notes',
    description: 'Agenda, notes and actions',
    title: 'Meeting notes',
    lines: [
      { kind: 'HeadingTwo', text: 'Agenda' },
      { kind: 'BulletedList', text: '' },
      { kind: 'HeadingTwo', text: 'Notes' },
      { kind: 'Paragraph', text: '' },
      { kind: 'HeadingTwo', text: 'Actions' },
      { kind: 'TodoList', text: '' },
    ],
  },
  {
    id: 'project',
    name: 'Project plan',
    description: 'Goal, milestones and open questions',
    title: 'Project plan',
    lines: [
      { kind: 'HeadingTwo', text: 'Goal' },
      { kind: 'Paragraph', text: '' },
      { kind: 'HeadingTwo', text: 'Milestones' },
      { kind: 'TodoList', text: '' },
      { kind: 'HeadingTwo', text: 'Open questions' },
      { kind: 'BulletedList', text: '' },
    ],
  },
  {
    id: 'review',
    name: 'Weekly review',
    description: 'What went well, what did not, next week',
    title: 'Weekly review',
    lines: [
      { kind: 'HeadingTwo', text: 'What went well' },
      { kind: 'BulletedList', text: '' },
      { kind: 'HeadingTwo', text: 'What did not' },
      { kind: 'BulletedList', text: '' },
      { kind: 'HeadingTwo', text: 'Next week' },
      { kind: 'TodoList', text: '' },
    ],
  },
  {
    id: 'reading',
    name: 'Reading notes',
    description: 'Quotes and takeaways',
    title: 'Reading notes',
    lines: [
      { kind: 'HeadingTwo', text: 'Source' },
      { kind: 'Paragraph', text: '' },
      { kind: 'HeadingTwo', text: 'Quotes' },
      { kind: 'Blockquote', text: '' },
      { kind: 'HeadingTwo', text: 'Takeaways' },
      { kind: 'BulletedList', text: '' },
    ],
  },
];

/** The outline of a new journal page. */
export const JOURNAL_LINES: readonly Line[] = [
  { kind: 'HeadingTwo', text: 'Today' },
  { kind: 'Paragraph', text: '' },
  { kind: 'HeadingTwo', text: 'To do' },
  { kind: 'TodoList', text: '' },
];
