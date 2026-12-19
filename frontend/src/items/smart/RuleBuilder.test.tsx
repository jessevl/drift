/**
 * @file RuleBuilder.test.tsx
 * @description The sentence builder as a form: every control has a label that reads like the sentence, kinds toggle, a field change resets the operator and value, rules for a kind appear once that kind is shown, groups can be added and removed.
 */
import { render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { chooseOption, optionValues } from '@/test-utils/select';
import { setupUser } from '@/test-utils/user';
import { RuleBuilder } from './RuleBuilder';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';
import { useItemsStore } from '@/stores/itemsStore';
import { makeItem } from '@/test-utils/items';

vi.mock('@/stores/destinationPickerStore', () => ({ useDestinationPickerStore: { getState: () => ({ requestChoose: vi.fn() }) } }));

const userEvent = setupUser();

function Harness({ initial, onDoc }: { initial: SmartDoc; onDoc: (doc: SmartDoc) => void }) {
  const [doc, setDoc] = useState(initial);
  return (
    <RuleBuilder
      doc={doc}
      onChange={(next) => {
        setDoc(next);
        onDoc(next);
      }}
    />
  );
}

const withRules = (rules: SmartDoc['root']['rules'], show: SmartDoc['show'] = []): SmartDoc => ({ ...emptySmartDoc(), show, root: { op: 'all', rules } });

describe('RuleBuilder', () => {
  it('labels the controls the way the sentence reads', () => {
    render(<Harness initial={withRules([{ field: 'tag', op: 'has_any', value: ['tax'] }])} onDoc={vi.fn()} />);
    const rule = screen.getByRole('group', { name: 'Rule: Tag has any of' });
    expect(within(rule).getByRole('combobox', { name: 'Field' })).toHaveAttribute('data-value', 'tag');
    expect(within(rule).getByRole('combobox', { name: 'Tag operator' })).toHaveAttribute('data-value', 'has_any');
    expect(within(rule).getByRole('button', { name: 'Remove tag tax' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Match all or any rule' })).toHaveAttribute('data-value', 'all');
  });

  it('turns a kind off and on, and keeps "everything" as the empty list', async () => {
    const seen = vi.fn();
    render(<Harness initial={emptySmartDoc()} onDoc={seen} />);
    const kinds = screen.getByRole('group', { name: 'Kinds to show' });
    expect(within(kinds).getAllByRole('button', { pressed: true })).toHaveLength(5);
    expect(within(kinds).queryByRole('button', { name: 'Tasks' })).toBeNull();
    await userEvent.click(within(kinds).getByRole('button', { name: 'Folders' }));
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ show: ['file', 'page', 'board', 'photo'] }));
    await userEvent.click(within(kinds).getByRole('button', { name: 'Folders' }));
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ show: [] }));
  });

  it('offers a field only once a kind it applies to is shown', () => {
    const { rerender } = render(<Harness initial={emptySmartDoc()} onDoc={vi.fn()} />);
    const options = () => optionValues(screen.getByRole('combobox', { name: '+ Add rule' }));
    expect(options()).toContain('size');
    expect(options()).toContain('kind');
    expect(options()).not.toContain('status');
    expect(options()).not.toContain('assignee');
    expect(options()).not.toContain('due');
    rerender(<Harness key="boards" initial={{ ...emptySmartDoc(), show: ['board'] }} onDoc={vi.fn()} />);
    expect(options()).not.toContain('size');
    expect(options()).not.toContain('kind');
    expect(options()).toContain('tag');
    rerender(<Harness key="pages" initial={{ ...emptySmartDoc(), show: ['page'] }} onDoc={vi.fn()} />);
    expect(options()).not.toContain('status');
    expect(options()).not.toContain('taken');
  });

  it('starts the operator and value over when the field changes', async () => {
    const seen = vi.fn();
    render(<Harness initial={withRules([{ field: 'tag', op: 'has_any', value: ['tax'] }])} onDoc={seen} />);
    chooseOption(screen.getByRole('combobox', { name: 'Field' }), 'modified');
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ root: { op: 'all', rules: [{ field: 'modified', op: 'is_today' }] } }));
    expect(screen.getByRole('group', { name: 'Rule: Modified is today' })).toBeInTheDocument();
  });

  it('adds a rule from the menu, edits its value and removes it', async () => {
    const seen = vi.fn();
    render(<Harness initial={emptySmartDoc()} onDoc={seen} />);
    chooseOption(screen.getByRole('combobox', { name: '+ Add rule' }), 'name');
    const rule = screen.getByRole('group', { name: 'Rule: Name contains' });
    await userEvent.type(within(rule).getByRole('textbox', { name: 'Name contains' }), 'tax');
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ root: { op: 'all', rules: [{ field: 'name', op: 'contains', value: 'tax' }] } }));
    await userEvent.click(within(rule).getByRole('button', { name: 'Remove rule: Name contains' }));
    expect(screen.queryByRole('group', { name: /Rule:/ })).toBeNull();
  });

  it('marks a rule that applies to part of what is shown', () => {
    render(<Harness initial={withRules([{ field: 'kind', op: 'is', value: ['pdf'] }], ['page', 'file'])} onDoc={vi.fn()} />);
    expect(screen.getByText('Files only')).toBeInTheDocument();
  });

  it('offers the slides, text and code families in a kind rule and stores the pick', async () => {
    const seen = vi.fn();
    render(<Harness initial={withRules([{ field: 'kind', op: 'is', value: [] }], ['file'])} onDoc={seen} />);
    const rule = screen.getByRole('group', { name: /^Rule: Kind is/ });
    for (const name of ['slides', 'text', 'code']) expect(within(rule).getByRole('button', { name })).toBeInTheDocument();
    await userEvent.click(within(rule).getByRole('button', { name: 'slides' }));
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ root: { op: 'all', rules: [{ field: 'kind', op: 'is', value: ['slides'] }] } }));
  });

  it('adds a group of any-of rules and removes it again', async () => {
    const seen = vi.fn();
    render(<Harness initial={emptySmartDoc()} onDoc={seen} />);
    chooseOption(screen.getByRole('combobox', { name: '+ Add group (any of)' }), 'tag');
    const group = screen.getByRole('group', { name: 'Group of rules' });
    expect(within(group).getByRole('combobox', { name: 'Match all or any of this group' })).toHaveAttribute('data-value', 'any');
    expect(within(group).getByRole('group', { name: 'Rule: Tag has any of' })).toBeInTheDocument();
    await userEvent.click(within(group).getByRole('button', { name: 'Remove group' }));
    expect(screen.queryByRole('group', { name: 'Group of rules' })).toBeNull();
  });

  it('names the folder to look in as it is shown, a page folder without its extension', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'pf', type: 'folder', name: 'Handbook.dpages' })]);
    render(<Harness initial={{ ...emptySmartDoc(), scope: { kind: 'folder', folder: 'pf', subtree: true } }} onDoc={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Where to look: Handbook' })).toHaveTextContent('Handbook');
  });

  it('shows a folder that is gone', () => {
    render(<Harness initial={withRules([{ field: 'location', op: 'in', value: { folder: 'gone', subtree: true } }])} onDoc={vi.fn()} />);
    expect(screen.getAllByText(/Folder missing/).length).toBeGreaterThan(0);
  });
});
