/**
 * @file FormPage.test.tsx
 * @description The public form page: it shows the form's questions (not hidden ones), checks required answers before sending, sends shown answers with the hidden prefilled one from the address, then shows the thank-you with "Submit another response"; a closed link says so.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FormPage } from './FormPage';
import { PublicError, type PublicForm } from './publicApi';

const fetchForm = vi.fn();
const sendForm = vi.fn();
vi.mock('./publicApi', async (original) => ({
  ...(await original<typeof import('./publicApi')>()),
  fetchForm: (...args: unknown[]) => fetchForm(...args),
  sendForm: (...args: unknown[]) => sendForm(...args),
}));

const form: PublicForm = {
  title: 'Report a bug',
  description: 'Tell us what broke.',
  submitText: 'Send',
  thanks: 'Thanks, we read every report.',
  submitAnother: true,
  maxFileSize: 1024,
  questions: [
    { id: 'f_name', name: 'Summary', type: 'text', required: true },
    { id: 'f_kind', name: 'Kind', type: 'select', required: false, options: [{ id: 'k_bug', name: 'Bug' }, { id: 'k_idea', name: 'Idea' }] },
    { id: 'f_why', name: 'Steps', type: 'longText', required: true, showIf: { field: 'f_kind', op: 'is', value: 'k_bug' } },
    { id: 'f_src', name: 'Source', type: 'text', required: false, hidden: true },
  ],
};

beforeEach(() => {
  window.history.replaceState(null, '', '/f/tok?prefill_f_src=newsletter&prefill_f_kind=Idea');
});
afterEach(() => {
  fetchForm.mockReset();
  sendForm.mockReset();
  window.history.replaceState(null, '', '/');
});

describe('the public form page', () => {
  it('checks, sends the shown and prefilled answers, and thanks', async () => {
    fetchForm.mockResolvedValue(form);
    sendForm.mockResolvedValue({ ok: true });
    render(<FormPage token="tok" />);
    expect(await screen.findByTestId('public-form-title')).toHaveTextContent('Report a bug');
    expect(screen.queryByText('Source')).toBeNull();
    expect(screen.queryByText('Steps')).toBeNull(); // Kind is prefilled as Idea, so the bug question stays hidden

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Summary is required.');

    fireEvent.change(screen.getByRole('textbox', { name: /Summary/ }), { target: { value: 'Crash on save' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendForm).toHaveBeenCalledWith('tok', { f_name: 'Crash on save', f_kind: 'k_idea', f_src: 'newsletter' }));
    expect(await screen.findByTestId('public-form-sent')).toHaveTextContent('Thanks, we read every report.');
    fireEvent.click(screen.getByRole('button', { name: 'Submit another response' }));
    expect(await screen.findByTestId('public-form')).toBeInTheDocument();
  });

  it('says when the link is closed', async () => {
    fetchForm.mockRejectedValue(new PublicError('gone', 410));
    render(<FormPage token="tok" />);
    expect(await screen.findByTestId('form-gone')).toHaveTextContent('This form is no longer available');
  });
});
