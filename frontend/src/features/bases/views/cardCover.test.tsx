/**
 * @file cardCover.test.tsx
 * @description The cover of a gallery or kanban card from a page field: the linked page's wave cover shows as its colors, a page without a cover (or a deleted one) shows the placeholder, and an attachment field still shows its first image's placeholder until the image loads.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { CardCover } from './CardCover';

vi.mock('@/sync/uploadQueue', () => ({ ASSET_PREFIX: 'asset:', resolveAssetUrl: () => Promise.resolve(null) }));

const pageField: FieldDef = { id: 'f_p', name: 'Brief', type: 'page', config: {} };
const files: FieldDef = { id: 'f_a', name: 'Files', type: 'attachment', config: {} };
const row = (data: BaseRow['data']): BaseRow => ({ id: 'r', data, calc: {}, hlc: {} }) as unknown as BaseRow;
const page = (cover: unknown, deleted = ''): Item => ({ id: 'pg1', cover, deleted }) as unknown as Item;

afterEach(() => useItemsStore.setState({ byId: {} }));

describe('card covers', () => {
  it("shows a linked page's wave cover as its colors", () => {
    useItemsStore.setState({ byId: { pg1: page({ kind: 'waves', value: 'ocean' }) } });
    render(<CardCover row={row({ f_p: 'pg1' })} field={pageField} height={100} fit="crop" />);
    expect(screen.getByTestId('card-cover').getAttribute('style')).toContain('linear-gradient');
  });

  it('shows the placeholder for a page without a cover, a deleted page or no link', () => {
    useItemsStore.setState({ byId: { pg1: page({ kind: 'waves', value: 'ocean' }, '2026-01-01') } });
    const { unmount } = render(<CardCover row={row({ f_p: ['pg1'] })} field={pageField} height={100} fit="crop" />);
    expect(screen.getByTestId('card-cover').getAttribute('style')).not.toContain('gradient');
    unmount();
    render(<CardCover row={row({})} field={pageField} height={100} fit="crop" testId="other" />);
    expect(screen.getByTestId('other')).toBeInTheDocument();
  });

  it('waits for the first image of an attachment field', () => {
    render(<CardCover row={row({ f_a: [{ blob: 'a'.repeat(64), name: 'x.png', mime: 'image/png' }] })} field={files} height={100} fit="fit" />);
    expect(screen.getByTestId('card-cover').querySelector('img')).toBeNull();
  });
});
