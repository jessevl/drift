/**
 * @file AiRewriteMenu.test.tsx
 * @description The AI panel: its sections list only the actions Compass offers (an empty section goes), the arrows move between them, Enter picks from the keyboard, a click picks with the pointer, Translate opens its languages in place, Escape closes and gives the focus back; on a phone the actions are tiles, three a row.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiFeature } from '@/api/compassApi';
import { useCompassStore } from '@/stores/compassStore';
import { AiRewriteMenu } from './AiRewriteMenu';
import { blockSections, PAGE_LABELS, PAGE_SECTIONS } from './menus/aiActions';

const mobile = vi.hoisted(() => ({ on: false }));
vi.mock('@frameer/shell/useShellMode', async (load) => ({ ...(await load<object>()), useIsMobile: () => mobile.on }));

const offer = (...features: AiFeature[]) => useCompassStore.setState({ features, hideAi: false });

afterEach(() => {
  mobile.on = false;
});

describe('AiRewriteMenu', () => {
  it('lists the sections of what Compass offers and is used with the keyboard', () => {
    offer('rewrite', 'translate', 'reshape');
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<AiRewriteMenu left={10} top={10} autoFocus onPick={onPick} onClose={onClose} title="AI" sections={blockSections(2)} />);
    const menu = screen.getByRole('menu', { name: 'AI' });
    expect(within(screen.getByRole('group', { name: 'Rewrite 2 blocks' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Fix spelling and grammar',
      'Shorter',
      'Simpler',
      'More formal',
      'More casual',
      'Translate',
    ]);
    expect(within(screen.getByRole('group', { name: 'Turn into' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['List', 'To-dos', 'Table']);
    expect(within(screen.getByRole('group', { name: 'Add below' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Summarize']);
    expect(document.activeElement?.textContent).toBe('Fix spelling and grammar');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Simpler');
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('Summarize');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Fix spelling and grammar');
    // A click from Enter has no pointer detail.
    fireEvent.click(screen.getByRole('menuitem', { name: 'More formal' }), { detail: 0 });
    expect(onPick).toHaveBeenLastCalledWith('formal', true);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Table' }), { detail: 1 });
    expect(onPick).toHaveBeenLastCalledWith('table', false);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('leaves out what Compass does not offer, and a section left empty', () => {
    offer('rewrite');
    render(<AiRewriteMenu left={10} top={10} autoFocus={false} onPick={vi.fn()} onClose={vi.fn()} title="AI" sections={blockSections(1)} />);
    expect(screen.getByRole('group', { name: 'Rewrite this block' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Translate' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Turn into' })).toBeNull();
  });

  it('opens the languages of Translate in place, and Back or Escape returns', () => {
    offer('rewrite', 'translate');
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<AiRewriteMenu left={10} top={10} autoFocus onPick={onPick} onClose={onClose} title="AI" sections={blockSections(1)} />);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Translate' }));
    expect(screen.getByRole('group', { name: 'Translate to' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Translate' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Nederlands/ }), { detail: 1 });
    expect(onPick).toHaveBeenLastCalledWith('translate', false, 'nl');
  });

  it('names the page actions from "/" in their own words', () => {
    offer('rewrite', 'keypoints', 'continue');
    render(<AiRewriteMenu left={10} top={10} autoFocus={false} onPick={vi.fn()} onClose={vi.fn()} title="Write with AI" sections={PAGE_SECTIONS} labels={PAGE_LABELS} />);
    expect(within(screen.getByRole('group', { name: 'From the page above' })).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Continue writing',
      'Summarize the page above',
      'Key points',
    ]);
  });

  it('is a sheet of tiles on a phone', () => {
    mobile.on = true;
    offer('rewrite', 'translate', 'reshape');
    render(<AiRewriteMenu left={10} top={10} autoFocus={false} onPick={vi.fn()} onClose={vi.fn()} title="AI" sections={blockSections(1)} />);
    const tiles = within(screen.getByRole('group', { name: 'Rewrite this block' })).getAllByRole('menuitem');
    expect(tiles.map((tile) => tile.textContent)).toEqual(['Fix', 'Shorter', 'Simpler', 'Formal', 'Casual', 'Translate']);
    expect(tiles[0]?.parentElement?.className).toContain('grid-cols-3');
  });

  it('lists nothing with "Show AI text" off', () => {
    useCompassStore.setState({ features: ['rewrite', 'translate', 'reshape'], hideAi: true });
    render(<AiRewriteMenu left={0} top={0} autoFocus={false} onPick={vi.fn()} onClose={vi.fn()} title="AI" sections={blockSections(1)} />);
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
  });

  it('closes on a press outside', () => {
    offer('rewrite');
    const onClose = vi.fn();
    render(<AiRewriteMenu left={10} top={10} autoFocus={false} onPick={vi.fn()} onClose={onClose} title="AI" sections={blockSections(1)} />);
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledWith(false);
  });
});
