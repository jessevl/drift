/**
 * @file paletteEntries.test.ts
 * @description Tests the command palette's entries: name ranking, empty text, commands by keyword, server name, tag and content results without repeats, tasks and people, the scopes with their counts and caps, the empty palette and the display order.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SearchHit, TaskHit } from '@/api/searchApi';
import { treeSnapshot } from '@/test-utils/items';
import { emptyEntries, suggestedFilters } from './paletteEmpty';
import { folderPathText, buildEntries, collapseEntries, commandEntries, createNamedEntries, cycleScope, entriesInScope, localItemEntries, matchRank, peopleEntries, rowEntries, scopeCounts, serverEntries, taskEntries } from './paletteEntries';

const snapshot = treeSnapshot({
  Docs: {
    children: {
      budget: { name: 'Budget.dpage' },
      'budget-2': { name: 'Budget plan.dpage' },
      'old-budget': { name: 'Old budget.dpage' },
      subbudget: { name: 'Subbudget.dpage' },
      trashed: { name: 'Budget gone.dpage', fields: { deleted: '2026-01-01 00:00:00.000Z' } },
      hidden: { name: 'Budget junk.dpage', fields: { hidden: true } },
    },
  },
  Inbox: { type: 'tasks', fields: { system: 'inbox' } },
});

const hit = (id: string, name: string, extra: Partial<SearchHit> = {}): SearchHit => ({ id, name, type: 'file', parent: '', path: '/Docs/', icon: '', color: '', match: 'name', ...extra });
const taskHit = (id: string, title: string): TaskHit => ({ id, title, titleSnippet: `<mark>${title}</mark>`, descriptionSnippet: '', dueDate: '2026-10-22', list: 'plan', listName: 'Renovation plan', completed: false });

describe('matchRank', () => {
  it('ranks exact, prefix, word prefix and substring in that order', () => {
    expect(matchRank('Budget', 'budget')).toBe(0);
    expect(matchRank('Budget plan', 'bud')).toBe(1);
    expect(matchRank('Old budget', 'bud')).toBe(2);
    expect(matchRank('Subbudget', 'bud')).toBe(3);
    expect(matchRank('Notes', 'bud')).toBeNull();
    expect(matchRank('Notes', '  ')).toBeNull();
  });
});

describe('localItemEntries', () => {
  it('lists matching live items best first, with their folder and scope', () => {
    const entries = localItemEntries(snapshot, 'budget');
    expect(entries.map((e) => e.title)).toEqual(['Budget.dpage', 'Budget plan.dpage', 'Old budget.dpage', 'Subbudget.dpage']);
    expect(entries[0]).toMatchObject({ group: 'Best match', scope: 'pages', subtitle: 'Docs', type: 'page', highlight: true, action: { kind: 'open', id: 'budget' } });
  });

  it('matches the extension only when the query has a dot', () => {
    expect(localItemEntries(snapshot, 'dp')).toEqual([]);
    expect(localItemEntries(snapshot, 'budget.dp').map((e) => e.title)).toContain('Budget.dpage');
  });

  it('respects the limit', () => {
    expect(localItemEntries(snapshot, 'budget', 2)).toHaveLength(2);
  });

  it('shows the latest changed items, without system items, for empty text', () => {
    const entries = localItemEntries(snapshot, '');
    expect(entries.every((e) => e.action.kind === 'open' && e.group === 'Recent' && !e.highlight)).toBe(true);
    expect(entries.map((e) => e.title)).not.toContain('Budget gone.dpage');
    expect(entries.map((e) => e.title)).not.toContain('Inbox');
  });
});

describe('commandEntries', () => {
  it('lists every command for empty text and filters by title or keyword', () => {
    expect(commandEntries('').length).toBeGreaterThan(8);
    expect(commandEntries('whiteboard').map((e) => e.title)).toEqual(['New whiteboard', 'Go to Whiteboards']);
    expect(commandEntries('todo').map((e) => e.title)).toEqual(['New task', 'Go to Tasks']);
    expect(commandEntries('zzzz')).toEqual([]);
  });

  it('carries what choosing does and belongs to the Commands scope', () => {
    expect(commandEntries('new page')[0]).toMatchObject({ scope: 'commands', action: { kind: 'create', what: 'page' } });
    expect(commandEntries('trash')[0]?.action).toEqual({ kind: 'go', to: '/drive/trash' });
  });
});

describe('serverEntries', () => {
  it('leaves out name matches the device already knows and names the folder', () => {
    const entries = serverEntries([hit('budget', 'Budget.dpage'), hit('far', 'Budget scan.pdf')], new Set(['budget']), snapshot);
    expect(entries.map((e) => e.id)).toEqual(['server-name-far']);
    expect(entries[0]).toMatchObject({ group: 'Best match', scope: 'files', title: 'Budget scan.pdf', subtitle: 'Docs' });
  });

  it('puts matches inside a document in their own group with the snippet, even for a synced item', () => {
    const entries = serverEntries([hit('budget', 'Budget.dpage', { type: 'page', match: 'content', snippet: 'tiles for the <mark>floor</mark>' })], new Set(['budget']), snapshot);
    expect(entries[0]).toMatchObject({ group: 'Inside pages and files', scope: 'pages', snippet: 'tiles for the <mark>floor</mark>', highlight: false });
  });
});

describe('tag matches', () => {
  const tagged = hit('budget-2', 'Budget plan.dpage', { type: 'page', match: 'tag', snippet: 'Tagged <mark>recipe</mark>' });

  it('show a synced item found by its tag among the best matches, with the tag on its second line', () => {
    const entries = buildEntries({ snapshot, query: 'recipe', hits: [tagged] });
    const entry = entries.find((e) => e.id === 'server-tag-budget-2');
    expect(entry).toMatchObject({ group: 'Best match', scope: 'pages', title: 'Budget plan.dpage', textSnippet: 'Tagged <mark>recipe</mark>', highlight: false });
  });

  it('are not repeated when the device already lists the item by its name', () => {
    const entries = buildEntries({ snapshot, query: 'budget plan', hits: [{ ...tagged, snippet: 'Tagged <mark>budget plan</mark>' }] });
    expect(entries.filter((e) => e.action.kind === 'open' && e.action.id === 'budget-2')).toHaveLength(1);
  });
});

describe('taskEntries and peopleEntries', () => {
  it('lists tasks with their list and due date', () => {
    expect(taskEntries([taskHit('t1', 'Pick tiles')])[0]).toMatchObject({
      group: 'Tasks',
      scope: 'tasks',
      subtitle: 'in Renovation plan · due Oct 22',
      action: { kind: 'openTask', list: 'plan', task: 't1' },
    });
  });

  it('words the due date as the task rows do: today, tomorrow, a weekday this week, else the date', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 12, 9, 0));
    try {
      const due = (dueDate: string) => taskEntries([{ ...taskHit('t3', 'Dentist'), listName: 'Inbox.dtasks', dueDate }])[0]?.subtitle;
      expect(due('2026-12-12 00:00:00.000Z')).toBe('in Inbox · due today');
      expect(due('2026-12-13 00:00:00.000Z')).toBe('in Inbox · due tomorrow');
      expect(due('2026-12-15 00:00:00.000Z')).toBe('in Inbox · due Tue');
      expect(due('2026-12-28 00:00:00.000Z')).toBe('in Inbox · due Dec 28');
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the list of a task hit without its extension', () => {
    const hit = { ...taskHit('t2', 'Milk'), listName: 'Household.dtasks' };
    expect(taskEntries([hit])[0]?.subtitle).toContain('in Household ·');
    expect(taskEntries([{ ...hit, dueDate: '' }])[0]?.subtitle).toBe('in Household');
  });

  it('lists members whose name contains the text, or all of them with no text', () => {
    const people = [
      { id: 'u1', name: 'Jelle' },
      { id: 'u2', name: 'Mila' },
    ];
    expect(peopleEntries(people, 'mil', 'u1').map((e) => e.title)).toEqual(['Mila']);
    expect(peopleEntries(people, '', 'u1').map((e) => e.title)).toEqual(['Jelle (you)', 'Mila']);
    expect(peopleEntries(people, 'mil', 'u1')[0]?.action).toEqual({ kind: 'filterPerson', id: 'u2' });
  });
});

describe('buildEntries', () => {
  it('orders best matches, matches inside documents, tasks, commands, people, then create entries', () => {
    const entries = buildEntries({
      snapshot,
      query: 'new',
      hits: [hit('far', 'New things.pdf'), hit('doc', 'Inside.pdf', { match: 'content', snippet: '<mark>new</mark> tiles' })],
      tasks: [taskHit('t', 'New sink')],
      people: [{ id: 'u3', name: 'Newton' }],
    });
    const order = ['Best match', 'Inside pages and files', 'Tasks', 'Commands', 'People', 'Create'];
    const groups = entries.map((e) => e.group);
    expect(groups).toEqual([...groups].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(new Set(groups)).toEqual(new Set(order));
  });

  it('does not repeat a synced item the local list cut off', () => {
    const entries = buildEntries({ snapshot, query: 'budget', hits: [hit('subbudget', 'Subbudget.dpage')] });
    expect(entries.filter((e) => e.id.endsWith('subbudget'))).toHaveLength(1);
  });

  it('gives a name match its text snippet for the preview, for server hits and for synced items alike', () => {
    const snippet = 'the <mark>budget</mark> for tiles';
    const unsynced = buildEntries({ snapshot, query: 'budget', hits: [hit('far', 'Budget far.pdf', { snippet })] });
    expect(unsynced.find((e) => e.id === 'server-name-far')).toMatchObject({ group: 'Best match', textSnippet: snippet, snippet: undefined });
    const synced = buildEntries({ snapshot, query: 'budget', hits: [hit('budget-2', 'Budget plan.dpage', { snippet })] });
    const local = synced.find((e) => e.action.kind === 'open' && e.action.id === 'budget-2');
    expect(local?.textSnippet).toBe(snippet);
  });

  it('offers no commands or create entries while a filter is on', () => {
    const entries = buildEntries({ snapshot, query: 'budget', filters: { kinds: ['page'] } });
    expect(entries.some((e) => e.group === 'Commands' || e.group === 'Create')).toBe(false);
  });
});

describe('filters', () => {
  const now = Date.parse('2026-10-11T12:00:00Z');
  const filterSnapshot = treeSnapshot({
    fresh: { name: 'Fresh.dpage', fields: { updated: '2026-10-11 08:00:00.000Z', updatedBy: 'mila' } },
    stale: { name: 'Stale.dpage', fields: { updated: '2026-01-01 08:00:00.000Z', updatedBy: 'jelle' } },
    list: { type: 'tasks', name: 'Fresh list.dtasks', fields: { updated: '2026-10-11 08:00:00.000Z', updatedBy: 'jelle' } },
  });

  it('narrows the device’s items by type, person and modified time', () => {
    const titles = (filters: Parameters<typeof localItemEntries>[3]) => localItemEntries(filterSnapshot, 'e', 8, filters, now).map((e) => e.title).sort();
    expect(titles({})).toEqual(['Fresh list.dtasks', 'Fresh.dpage', 'Stale.dpage']);
    expect(titles({ kinds: ['tasks'] })).toEqual(['Fresh list.dtasks']);
    expect(titles({ people: ['mila'] })).toEqual(['Fresh.dpage']);
    expect(titles({ modified: 'week' })).toEqual(['Fresh list.dtasks', 'Fresh.dpage']);
  });
});

describe('createNamedEntries', () => {
  it('offers page, task list, whiteboard and task for a name nobody has', () => {
    const entries = createNamedEntries(snapshot, 'Taxes');
    expect(entries.map((e) => e.title)).toEqual(['Create page “Taxes”', 'Create task list “Taxes”', 'Create whiteboard “Taxes”', 'Create task “Taxes”']);
    expect(entries[0]?.action).toEqual({ kind: 'createNamed', type: 'page', name: 'Taxes' });
    expect(entries[3]?.action).toEqual({ kind: 'createTask', title: 'Taxes' });
  });

  it('offers one row on a phone, and it stays last', () => {
    expect(entriesInScope(createNamedEntries(snapshot, 'Taxes', true), 'all').map((e) => e.title)).toEqual(['Create page “Taxes”']);
    const all = entriesInScope(buildEntries({ snapshot, query: 'Taxes', singleCreate: true }), 'all');
    expect(all.filter((e) => e.group === 'Create')).toHaveLength(1);
    expect(all[all.length - 1]?.group).toBe('Create');
  });

  it('in the Tasks scope offers Create task, not Create page; in Pages, Create page; on a phone too', () => {
    for (const single of [false, true]) {
      const entries = buildEntries({ snapshot, query: 'Taxes', singleCreate: single });
      expect(entriesInScope(entries, 'tasks').map((e) => e.title)).toEqual(['Create task “Taxes”']);
      expect(entriesInScope(entries, 'pages').map((e) => e.title)).toEqual(['Create page “Taxes”']);
    }
    // The phone's All keeps its one row.
    expect(entriesInScope(buildEntries({ snapshot, query: 'Taxes', singleCreate: true }), 'all').filter((e) => e.group === 'Create').map((e) => e.title)).toEqual(['Create page “Taxes”']);
  });

  it('offers nothing for empty text or when an item already has exactly that name', () => {
    expect(createNamedEntries(snapshot, '  ')).toEqual([]);
    expect(createNamedEntries(snapshot, 'budget')).toEqual([]);
    expect(createNamedEntries(snapshot, 'Budget gone')).toHaveLength(4); // a trashed item does not count
  });
});

describe('scopes', () => {
  const entries = buildEntries({
    snapshot,
    query: 'budget',
    hits: [hit('far', 'Budget scan.pdf'), hit('doc', 'Budget notes.pdf', { match: 'content', snippet: '<mark>budget</mark>' })],
    tasks: [taskHit('t', 'Budget review')],
  });

  it('cycles through the scopes and wraps', () => {
    expect(cycleScope('all')).toBe('files');
    expect(cycleScope('commands')).toBe('all');
    expect(cycleScope('all', true)).toBe('commands');
  });

  it('counts results per scope; commands and create entries are not results', () => {
    const counts = scopeCounts(entries);
    expect(counts.pages).toBe(4);
    expect(counts.files).toBe(2);
    expect(counts.tasks).toBe(1);
    expect(counts.all).toBe(7);
    expect(entriesInScope(entries, 'tasks').map((e) => e.title)).toEqual(['Budget review']);
    expect(entriesInScope(entries, 'all')).toHaveLength(entries.length);
  });

  it('cuts each result group in the collapsed list and shows everything when expanded or scoped', () => {
    const many = buildEntries({ snapshot, query: 'budget', hits: Array.from({ length: 8 }, (_, i) => hit(`h${i}`, `Budget ${i}.pdf`)) });
    const best = (list: typeof many) => list.filter((e) => e.group === 'Best match').length;
    expect(best(collapseEntries(many, 'all', false))).toBe(5);
    expect(best(collapseEntries(many, 'all', true))).toBe(12);
    expect(best(collapseEntries(entriesInScope(many, 'files'), 'files', false))).toBe(8);
  });
});

describe('emptyEntries', () => {
  it('lists recent searches, suggested filters and smart folders before anything is typed', () => {
    const withSmart = treeSnapshot({ Needs: { type: 'smart', name: 'Needs me.dsmart', fields: { excerpt: 'Tasks · assigned to you' } }, page: { name: 'Plan.dpage' } });
    const entries = emptyEntries({
      snapshot: withSmart,
      recents: [{ q: 'floor plan', filters: {}, n: 3 }],
      smartCounts: { Needs: { total: 6, capped: false } },
      nameOf: () => 'Mila',
      me: 'u1',
    });
    const groups = [...new Set(entries.map((e) => e.group))];
    expect(groups).toEqual(['Recent searches', 'Try a filter', 'Saved as smart folders', 'Recent']);
    expect(entries[0]).toMatchObject({ title: 'floor plan', subtitle: '3 results', action: { kind: 'search', q: 'floor plan' } });
    expect(entries.find((e) => e.group === 'Saved as smart folders')).toMatchObject({ title: 'Needs me', subtitle: '6 matches' });
    expect(suggestedFilters('u1').map((f) => f.label)).toContain('Edited by me');
    expect(suggestedFilters('').map((f) => f.label)).not.toContain('Edited by me');
    expect(suggestedFilters('').find((f) => f.label === 'Due soon')?.filters).toEqual({ due: 'soon' });
    expect(suggestedFilters('').map((f) => f.label)).not.toContain('Shared with me');
  });
});

describe('records of bases', () => {
  const row = { id: 'r1', base: 'b1', baseName: 'Hiring', title: 'Rui', fieldName: 'Notes', snippet: 'met at <mark>zeppelin</mark>' };

  it('lists them in their own group, under their base, opening the record', () => {
    const [entry] = rowEntries([row, { ...row, id: 'r2', title: '' }]);
    expect(entry).toMatchObject({ group: 'Records in bases', scope: 'files', title: 'Rui', subtitle: 'in Hiring · Notes', snippet: row.snippet, action: { kind: 'openRow', base: 'b1', row: 'r1' } });
    expect(rowEntries([{ ...row, title: '' }])[0]?.title).toBe('Untitled');
  });

  it('places them after the tasks and before the commands', () => {
    const entries = buildEntries({ snapshot, query: 'zeppelin', tasks: [taskHit('t1', 'zeppelin')], rows: [row] });
    const groups = entries.map((e) => e.group);
    expect(groups.indexOf('Records in bases')).toBeGreaterThan(groups.indexOf('Inside pages and files'));
    expect(collapseEntries([...entries, ...rowEntries([row, row, row, row, row].map((r, i) => ({ ...r, id: `x${i}` })))], 'all', false).filter((e) => e.group === 'Records in bases')).toHaveLength(4);
  });
});

describe('folderPathText', () => {
  it('names the folders an item lives in, or Drive for the root', () => {
    const tree = treeSnapshot({ Clients: { children: { Noord: { children: { 'a.pdf': {} } } } } });
    const leaf = tree.byId['a.pdf'];
    expect(leaf).toBeDefined();
    expect(folderPathText(leaf?.path ?? '', tree)).toBe('Clients / Noord');
    expect(folderPathText('', tree)).toBe('Drive');
    expect(folderPathText('/gone/Noord/', tree)).toBe('… / Noord');
  });
});

describe('serverEntries thumbnails', () => {
  it('carries the thumbnails of a photo hit, so its row shows the picture, and none for a document', () => {
    const thumbs = { s: '/api/blobs/abc?v=s' };
    const entries = serverEntries([hit('p', 'IMG_1.jpg', { mime: 'image/jpeg', thumbs }), hit('d', 'Policy.pdf', { mime: 'application/pdf', thumbs })], new Set(), snapshot);
    expect(entries.find((e) => e.title === 'IMG_1.jpg')?.thumbs).toEqual(thumbs);
    expect(entries.find((e) => e.title === 'Policy.pdf')?.thumbs).toBeUndefined();
  });
});
