/**
 * @file lists.tsx
 * @description The three flat list items (a list is a run of item blocks, nesting is each item's depth): bulleted (bullets by
 * depth), numbered (CSS counters the wrappers set, so an item never redraws when one above it changes; 1., a., i. by depth)
 * and to-do (a check button, or Cmd/Ctrl+Enter; `- [ ] ` in a bulleted item makes it one).
 * Enter on an empty item outdents it or leaves the list, Backspace at the start joins it to the block above (the kernel's:
 * no outdent first), Tab nests,
 * and Enter at the start of an item opens an empty item above.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import { Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';
import { isContentElement, type ContentElement } from '../types';
import type { KeyContext, TextBlockDef, TextRenderProps } from './contract';
import { leaveEmptyItem, nest } from './behaviours';
import { TodoCheck } from './todoCheck';

function BulletView({ attributes, children, element }: TextRenderProps) {
  return <div {...attributes} data-element-type={element.type} className="en-li en-bullet">{children}</div>;
}

function NumberView({ attributes, children, element }: TextRenderProps) {
  // The number is the element's ::before (a CSS counter); the text goes in a column of its own beside it.
  return (
    <div {...attributes} data-element-type={element.type} className="en-li en-number">
      <span className="en-number-text">{children}</span>
    </div>
  );
}

/** A to-do: the box is a button ("Mark as checked"), pressed without taking the caret from the text (todoCheck). */
function TodoView({ attributes, children, element }: TextRenderProps) {
  const editor = useSlateStatic();
  const readOnly = useReadOnly();
  const checked = element.props?.checked === true;
  const toggle = () => {
    const path = ReactEditor.findPath(editor as ReactEditor, element);
    Transforms.setNodes<ContentElement>(editor, { props: { ...element.props, checked: !checked } }, { at: path });
  };
  return (
    <div {...attributes} className={`en-li en-todo ${checked ? 'en-done' : ''}`} data-element-type={element.type} data-checked={checked}>
      <TodoCheck checked={checked} readOnly={readOnly} onToggle={toggle} />
      <span className="en-todo-text">{children}</span>
    </div>
  );
}

const keys: TextBlockDef['keys'] = { enter: leaveEmptyItem, tab: nest };

export const bulletedList: TextBlockDef = {
  kind: 'text',
  type: 'BulletedList',
  element: 'bulleted-list',
  defaultProps: () => ({ nodeType: 'block' }),
  Render: BulletView,
  keys,
  continues: true,
  rewritable: true,
  shortcuts: { space: /^\s*(?:-|\*)$/, words: ['-'] },
  slash: { title: 'Bulleted list', description: 'Create a list with bullets', group: 'Lists', icon: 'line:list', shortcut: '-', aliases: ['ul', 'bullets', 'bullet', 'list'] },
};

export const numberedList: TextBlockDef = {
  kind: 'text',
  type: 'NumberedList',
  element: 'numbered-list',
  defaultProps: () => ({ nodeType: 'block' }),
  Render: NumberView,
  keys,
  continues: true,
  counts: true,
  rewritable: true,
  shortcuts: { space: /^\s*\d+\.$/, words: ['1.'] },
  slash: { title: 'Numbered list', description: 'Create a numbered list', group: 'Lists', icon: 'mono:1.', shortcut: '1.', aliases: ['ol', 'ordered', 'numbers', 'list'] },
};

/** Cmd/Ctrl+Enter checks or unchecks the to-do at the caret (Yoopta's lists plugin binds it too). */
function checkKey(ctx: KeyContext, event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return false;
  const element = ctx.block.children[0];
  if (!isContentElement(element)) return false;
  Transforms.setNodes<ContentElement>(ctx.editor, { props: { ...element.props, checked: element.props?.checked !== true } }, { at: ctx.path.concat(0) });
  return true;
}

export const todoList: TextBlockDef = {
  kind: 'text',
  type: 'TodoList',
  element: 'todo-list',
  defaultProps: () => ({ nodeType: 'block', checked: false }),
  Render: TodoView,
  // The item made by Enter starts unchecked (setType gives it the fresh props).
  keys: { ...keys, afterSplit: (next) => next.setType('TodoList'), keydown: checkKey },
  continues: true,
  rewritable: true,
  shortcuts: { space: /^\s*(?:\[\]|\[ \]|- \[\]|- \[ \])$/i, spaceFrom: ['Paragraph', 'BulletedList'], words: ['[]'] },
  slash: { title: 'To-do list', description: 'Track tasks with checkboxes', group: 'Lists', icon: 'line:complete', shortcut: '[]', aliases: ['todo', 'checkbox', 'task', 'check'] },
};
