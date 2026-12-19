/**
 * @file OfficeSettings.test.tsx
 * @description Tests the Integrations panel: it describes the built-in document editor and the formats it edits, and offers no editor choice, server or connection test.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OfficeSettings } from './OfficeSettings';

afterEach(cleanup);

describe('OfficeSettings', () => {
  it('describes the built-in editor and the formats it edits, with nothing to choose or connect', () => {
    render(<OfficeSettings />);
    expect(screen.getByRole('region', { name: 'Document editor' })).toBeTruthy();
    expect(screen.getByTestId('office-status').textContent).toContain('Built in');
    expect(screen.getByText('.docx, .xlsx, .pptx')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/server/i)).toBeNull();
  });
});
