/**
 * @file syntheticPage.ts
 * @description A long page as a stored block map, for timing the editor: a repeating run of a heading,
 * paragraphs with marks, bulleted (one nested), numbered and to-do items, a quote, and a divider every fifty blocks.
 * Used by: page-editor-perf.spec.
 */
const WORDS = 'the quiet harbour keeps small boats and slow mornings while gulls argue over crusts and the tide forgets nothing at all'.split(' ');

const RUN: Array<[type: string, element: string, depth: number]> = [
  ['HeadingTwo', 'heading-two', 0],
  ['Paragraph', 'paragraph', 0],
  ['Paragraph', 'paragraph', 0],
  ['BulletedList', 'bulleted-list', 0],
  ['BulletedList', 'bulleted-list', 1],
  ['NumberedList', 'numbered-list', 0],
  ['NumberedList', 'numbered-list', 0],
  ['TodoList', 'todo-list', 0],
  ['Blockquote', 'blockquote', 0],
  ['Paragraph', 'paragraph', 0],
];

export function syntheticPage(count: number): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  for (let order = 0; order < count; order++) {
    const id = `s${order}`;
    if (order % 50 === 49) {
      doc[id] = { id, type: 'Divider', meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: 'divider', props: { nodeType: 'void', theme: 'solid', color: '#EFEFEE' }, children: [{ text: '' }] }] };
      continue;
    }
    const [type, element, depth] = RUN[order % RUN.length] ?? ['Paragraph', 'paragraph', 0];
    const length = type === 'Paragraph' ? 30 : 8;
    const words = Array.from({ length }, (_, i) => WORDS[(i + order) % WORDS.length]).join(' ');
    const children = type === 'Paragraph' ? [{ text: `${words.slice(0, 40)} ` }, { text: 'marked words', bold: true }, { text: ` ${words.slice(40)}` }] : [{ text: type === 'HeadingTwo' ? `Section ${order / 10}` : words }];
    const props: Record<string, unknown> = type === 'TodoList' ? { nodeType: 'block', checked: order % 20 === 7 } : { nodeType: 'block' };
    doc[id] = { id, type, meta: { order, depth }, value: [{ id: `${id}-e`, type: element, children, props }] };
  }
  return doc;
}
