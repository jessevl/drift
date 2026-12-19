/**
 * @file TemplateCards.test.tsx
 * @description Tests the template cards shared by Pages, Whiteboards and Bases: one heading, a card per template with its name and line and the `template-<id>` test id, the picked id, and the heading's action.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TemplateCards } from './TemplateCards';

const TEMPLATES = [
  { id: 'blank', object: 'blank', name: 'Blank', description: 'An empty board to draw on' },
  { id: 'kanban', object: 'kanban', name: 'Kanban', description: 'To do, Doing and Done' },
];

describe('TemplateCards', () => {
  it('lists a card per template under one heading', () => {
    render(<TemplateCards set="boards" templates={TEMPLATES} onPick={() => undefined} />);
    expect(screen.getByRole('heading', { name: 'Start from a template' })).toBeInTheDocument();
    const cards = within(screen.getByRole('list', { name: 'Templates' })).getAllByRole('button');
    expect(cards).toHaveLength(2);
    expect(screen.getByTestId('template-kanban')).toHaveTextContent('KanbanTo do, Doing and Done');
  });

  it('hands back the picked template id', () => {
    const onPick = vi.fn();
    render(<TemplateCards set="boards" templates={TEMPLATES} onPick={onPick} />);
    fireEvent.click(screen.getByTestId('template-kanban'));
    expect(onPick).toHaveBeenCalledWith('kanban');
  });

  it('puts the action beside the heading', () => {
    render(<TemplateCards set="bases" templates={TEMPLATES} onPick={() => undefined} action={<button type="button">Import a file</button>} />);
    expect(screen.getByRole('button', { name: 'Import a file' })).toBeInTheDocument();
  });
});
