/**
 * @file chromeIcons.test.tsx
 * @description Tests Frameer's chrome icons as the app wires them: each carries `data-chrome` (the hook for the hover gesture in motion.css), the app's replacement is used when the provider has one, and Frameer's smart empty states and `common/Icons` draw through the provider instead of their own Lucide or SVG icons.
 * Used by: Vitest.
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChromeIcon, ChromeIconsProvider } from '@frameer/components/ui/ChromeIcons';
import { SmartEmptyState } from '@frameer/components/ui/SmartEmptyState';
import { AlignLeftIcon, DownloadIcon, ListViewIcon, XIcon } from '@frameer/components/common/Icons';

const Mine = ({ className, 'data-chrome': chrome }: { className?: string; 'data-chrome'?: string }) => <svg data-testid="mine" data-chrome={chrome} className={className} />;

describe('chrome icons', () => {
  it('mark every icon with its name, replaced or not', () => {
    const { container, getByTestId } = render(
      <ChromeIconsProvider icons={{ close: Mine }}>
        <ChromeIcon name="close" />
        <ChromeIcon name="chevronRight" />
      </ChromeIconsProvider>,
    );
    expect(getByTestId('mine').getAttribute('data-chrome')).toBe('close');
    expect(container.querySelector('svg:not([data-testid])')?.getAttribute('data-chrome')).toBe('chevronRight');
  });

  it('draw the smart empty states and the shared close icon through the provider', () => {
    const { getAllByTestId } = render(
      <ChromeIconsProvider icons={{ inbox: Mine, plus: Mine, close: Mine }}>
        <SmartEmptyState type="inbox" actionLabel="Add" onAction={() => undefined} />
        <XIcon className="w-4 h-4" />
      </ChromeIconsProvider>,
    );
    expect(getAllByTestId('mine').map((node) => node.getAttribute('data-chrome'))).toEqual(['inbox', 'plus', 'close']);
  });

  it('draw the view, arrow and formatting icons of common/Icons through the provider', () => {
    const { getAllByTestId } = render(
      <ChromeIconsProvider icons={{ listView: Mine, download: Mine, alignLeft: Mine }}>
        <ListViewIcon />
        <DownloadIcon />
        <AlignLeftIcon />
      </ChromeIconsProvider>,
    );
    expect(getAllByTestId('mine').map((node) => node.getAttribute('data-chrome'))).toEqual(['listView', 'download', 'alignLeft']);
  });
});
