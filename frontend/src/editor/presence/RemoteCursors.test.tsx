/**
 * @file RemoteCursors.test.tsx
 * @description Tests the remote cursors of the page editor: a peer's caret shows with their name when their block is on the page, a peer without a cursor or in an unknown block shows nothing, and this person's selection is published as presence state.
 * Used by: Vitest.
 */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentSource } from '@/editor/documentSource';
import type { Peer } from '@/sync/presence/table';
import { need } from '@/test-utils/need';
import { RemoteCursors } from './RemoteCursors';

const presence = vi.hoisted(() => ({ peers: new Map<string, unknown>(), publish: vi.fn() }));
vi.mock('@/sync/presence/usePresence', () => ({ usePresence: () => ({ peers: presence.peers, people: [], publish: presence.publish }) }));

const source: DocumentSource = { read: () => ({}), subscribe: vi.fn(() => () => undefined) };

const peer = (state: Record<string, unknown> | null): Peer => ({ key: 'tab-1', user: 'u-mila', name: 'Mila', x: 0, y: 0, tool: '', state, seenAt: 0 });

function mount() {
  const area = document.createElement('div');
  area.innerHTML = '<div data-yoopta-block-id="blk"><p>Running total</p></div>';
  document.body.append(area);
  const ref = { current: area };
  return { area, ref, view: render(<RemoteCursors itemId="p" source={source} areaRef={ref} />) };
}

beforeEach(() => {
  presence.peers = new Map();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('RemoteCursors', () => {
  it('draws a peer caret with their name', () => {
    presence.peers = new Map([['tab-1', peer({ b: 'blk', a: 3, h: 3 })]]);
    mount();
    expect(screen.getByTestId('remote-cursor')).toHaveAttribute('data-user', 'u-mila');
    expect(screen.getByText('Mila')).toBeInTheDocument();
  });

  it('draws nothing for a peer without a cursor or in a block this page does not have', () => {
    presence.peers = new Map([
      ['tab-1', peer(null)],
      ['tab-2', { ...peer({ b: 'gone', a: 0, h: 0 }), key: 'tab-2' }],
    ]);
    mount();
    expect(screen.queryByTestId('remote-cursors')).toBeNull();
  });

  it('publishes this person\'s selection as presence state', () => {
    const { area } = mount();
    const text = need(need(area.querySelector('p')).firstChild);
    act(() => {
      need(window.getSelection()).setBaseAndExtent(text, 2, text, 5);
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(presence.publish).toHaveBeenCalledWith({ state: { b: 'blk', a: 2, h: 5 } });
  });
});
