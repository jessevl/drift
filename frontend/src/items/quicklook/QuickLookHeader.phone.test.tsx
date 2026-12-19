/**
 * @file QuickLookHeader.phone.test.tsx
 * @description The phone's Quick Look bar: close, the heart or star, Share, Info and More, each a 44 px target in a row, so Share is one tap and not More then Share.
 * Used by: Vitest.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { makeItem } from '@/test-utils/items';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@frameer/components/ui/FloatingSurface', async (original) => ({ ...(await original<object>()), usePhoneWidth: () => true }));
vi.mock('@/items/actions/operations', () => ({ downloadItems: vi.fn(), setStarred: vi.fn() }));
vi.mock('@/items/quicklook/useItemFacts', () => ({ useLocationName: () => '', useVersionLabel: () => '', useItemMeta: () => ({}) }));

import { QuickLookHeader } from './QuickLookHeader';

const props = { infoOpen: false, onToggleInfo: vi.fn(), historyOpen: false, onClose: vi.fn() };
const pdf = makeItem({ id: 'd1', type: 'file', name: 'policy.pdf', mime: 'application/pdf' });

afterEach(cleanup);

describe('QuickLookHeader on a phone', () => {
  it('has Share in the bar as an icon button that opens the share dialog', () => {
    const open = vi.spyOn(useShareDialogStore.getState(), 'open');
    render(<QuickLookHeader item={pdf} {...props} />);
    const share = screen.getByRole('button', { name: 'Share' });
    expect(share.className).toMatch(/max-sm:h-11/);
    share.click();
    expect(open).toHaveBeenCalledWith(pdf);
  });
});
