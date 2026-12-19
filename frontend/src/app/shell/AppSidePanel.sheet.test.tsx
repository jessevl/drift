/**
 * @file AppSidePanel.sheet.test.tsx
 * @description The side panel on a phone: the sheet draws the registered heading in a row under its title, and a panel registered with `sheetHeading: false` draws no row at all (no empty bordered strip under "Details").
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const location = { pathname: '/drive/x/y' };
vi.mock('@tanstack/react-router', () => ({ useLocation: () => location, useRouter: () => ({ history: { push: vi.fn() } }), useSearch: () => ({}), useNavigate: () => vi.fn() }));
vi.mock('@frameer/shell/useShellMode', async (original) => ({ ...(await original<typeof import('@frameer/shell/useShellMode')>()), useIsMobile: () => true, useIsCompact: () => true }));

const { AppSidePanel } = await import('./AppSidePanel');
const { registerSidePanel } = await import('./sidePanelConfig');
const { useNavigationStore } = await import('@/stores/navigationStore');

const Body = () => <p>Panel body</p>;
const Heading = () => <span>Own heading</span>;

beforeEach(() => {
  useNavigationStore.setState({ sidePanelOpen: true });
});

describe('AppSidePanel on a phone', () => {
  it('draws the registered heading in a row under the sheet title', () => {
    registerSidePanel({ id: 'info', label: 'Info', Component: Body, Heading });
    render(<AppSidePanel />);
    expect(screen.getByText('Own heading')).toBeInTheDocument();
    expect(document.getElementById('side-panel-body')?.previousElementSibling).not.toBeNull();
  });

  it('draws no heading row for a panel registered with sheetHeading: false', () => {
    registerSidePanel({ id: 'info', label: 'Info', Component: Body, Heading, sheetHeading: false });
    render(<AppSidePanel />);
    expect(screen.getByText('Panel body')).toBeInTheDocument();
    expect(screen.queryByText('Own heading')).toBeNull();
    expect(document.getElementById('side-panel-body')?.previousElementSibling).toBeNull();
  });
});
