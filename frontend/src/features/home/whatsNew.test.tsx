/**
 * @file whatsNew.test.tsx
 * @description Tests Drift's wiring of What's new: the build's notes and version reach Frameer's card, the card shows the changes behind Open, is gone once they were read on this device (under Drift's own key), and a build without notes shows nothing.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const notes = btoa('feat(home): greeting desk beside the greeting\nchore: tidy');

async function load(env: { version: string; notes: string }) {
  vi.resetModules();
  vi.stubEnv('VITE_APP_VERSION', env.version);
  vi.stubEnv('VITE_WHATS_NEW', env.notes);
  const { whatsNew } = await import('./whatsNew');
  const { WhatsNewCard } = await import('@frameer/components/ui/WhatsNewCard');
  return { whatsNew, card: <WhatsNewCard source={whatsNew} appName="Drift" testId="home-whats-new" /> };
}

describe('Drift what is new', () => {
  beforeEach(() => localStorage.clear());

  it('shows the version, and the changes behind Open', async () => {
    const { card } = await load({ version: '0.1.4', notes });
    render(card);
    expect(screen.getByText("What's new in Drift 0.1.4")).toBeInTheDocument();
    expect(screen.getByText('1 change')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByText('Greeting desk beside the greeting')).toBeInTheDocument();
  });

  it('is gone once this release has been read here, and reading it is kept under Drift’s key', async () => {
    const { card, whatsNew } = await load({ version: '0.1.4', notes });
    expect(whatsNew.hasUnseen()).toBe(true);
    whatsNew.markSeen();
    expect(localStorage.getItem('drift.whatsNew.seen')).toBe('0.1.4');
    const { container } = render(card);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for a build without notes', async () => {
    const { card, whatsNew } = await load({ version: '', notes: '' });
    expect(whatsNew.hasUnseen()).toBe(false);
    const { container } = render(card);
    expect(container).toBeEmptyDOMElement();
  });
});
