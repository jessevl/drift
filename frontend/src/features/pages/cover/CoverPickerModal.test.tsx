/**
 * @file CoverPickerModal.test.tsx
 * @description Tests the Unsplash tab of the cover picker: always present, a setup hint without a server key, search with one.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useConfigStore } from '@/stores/configStore';
import { CoverPickerModal } from './CoverPickerModal';

function setFeatures(features: string[]) {
  useConfigStore.setState({ config: { version: '', registrationOpen: false, features } });
}

function open() {
  render(<CoverPickerModal current={null} onPick={() => undefined} onClose={() => undefined} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Unsplash' }));
}

describe('CoverPickerModal Unsplash tab', () => {
  beforeEach(() => setFeatures([]));

  it('shows the tab and a setup hint when the server has no key', () => {
    open();
    expect(screen.getByText('Set up Unsplash')).toBeInTheDocument();
    expect(screen.getByText('DRIFT_UNSPLASH_ACCESS_KEY')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Unsplash developer page' })).toHaveAttribute('href', 'https://unsplash.com/developers');
    expect(screen.queryByLabelText('Search Unsplash')).not.toBeInTheDocument();
  });

  it('shows the search when the server has a key', () => {
    setFeatures(['unsplash']);
    open();
    expect(screen.getByLabelText('Search Unsplash')).toBeInTheDocument();
    expect(screen.queryByText('Set up Unsplash')).not.toBeInTheDocument();
  });
});
