/**
 * @file ViewerPill.test.tsx
 * @description Tests Quick Look's control pill: only the groups a viewer gives it appear, pages step within their range, zoom steps and stops at its limits, and rotate and the extra buttons answer. And a photo's ZoomControl (Quick Look's header): the true percentage at fit, the stops, Fit and 100 %, its limits, the live percentage, and the phone's one button between fit and 100 %.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PillButton, ViewerPill, ZoomControl } from './ViewerPill';

describe('ViewerPill', () => {
  it('shows only the groups it is given and nothing when it has none', () => {
    const { container, rerender } = render(<ViewerPill zoom={{ value: 1, onChange: vi.fn() }} />);
    expect(screen.getByRole('group', { name: 'Zoom' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Pages' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rotate' })).toBeNull();
    rerender(<ViewerPill />);
    expect(container).toBeEmptyDOMElement();
  });

  it('steps pages and stops at the first and the last', () => {
    const onPage = vi.fn();
    const { rerender } = render(<ViewerPill page={{ current: 3, total: 200, onPage, testId: 'pdf-page-indicator' }} />);
    expect(screen.getByTestId('pdf-page-indicator')).toHaveTextContent('3 / 200');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(onPage.mock.calls).toEqual([[4], [2]]);
    rerender(<ViewerPill page={{ current: 1, total: 200, onPage, testId: 'pdf-page-indicator' }} />);
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    rerender(<ViewerPill page={{ current: 200, total: 200, onPage, testId: 'pdf-page-indicator' }} />);
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('zooms by a quarter and disables the buttons at the limits', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ViewerPill zoom={{ value: 1, onChange }} />);
    expect(screen.getByTestId('quicklook-zoom')).toHaveTextContent('100%');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(onChange).toHaveBeenCalledWith(1.25);
    rerender(<ViewerPill zoom={{ value: 8, onChange }} />);
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  });

  it('rotates, and holds the extra buttons a viewer adds', () => {
    const onRotate = vi.fn();
    const onSearch = vi.fn();
    render(
      <ViewerPill
        rotate={{ onRotate }}
        trailing={
          <PillButton label="Search in document" pressed={false} onClick={onSearch}>
            s
          </PillButton>
        }
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search in document' }));
    expect(onRotate).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Search in document' })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('ZoomControl', () => {
  // A 4000 px wide photo fitted 940 CSS px wide on a 1× screen: fit is 23.5 %.
  const FIT = 940 / 4000;

  it('shows the fitted view’s true percentage, and Fit pressed', () => {
    render(<ZoomControl zoom={1} fitScale={FIT} onChange={vi.fn()} placement="header" />);
    expect(screen.getByTestId('quicklook-zoom')).toHaveTextContent('24%');
    expect(screen.getByRole('status')).toHaveTextContent('Zoom 24%');
    expect(screen.getByRole('button', { name: 'Fit to screen' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Zoom to 100%/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  });

  it('steps to the next stop, and Fit and 100 % jump there', () => {
    const onChange = vi.fn();
    render(<ZoomControl zoom={1} fitScale={FIT} onChange={onChange} placement="header" />);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(0.25 / FIT, 6));
    fireEvent.click(screen.getByRole('button', { name: /Zoom to 100%/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(1 / FIT, 6));
    fireEvent.click(screen.getByRole('button', { name: 'Fit to screen' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('reads 100 % at one original pixel per screen pixel and stops at 800 %', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ZoomControl zoom={1 / FIT} fitScale={FIT} onChange={onChange} placement="header" />);
    expect(screen.getByTestId('quicklook-zoom')).toHaveTextContent('100%');
    expect(screen.getByRole('button', { name: /Zoom to 100%/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(0.5 / FIT, 6));
    rerender(<ZoomControl zoom={8 / FIT} fitScale={FIT} onChange={onChange} placement="header" />);
    expect(screen.getByTestId('quicklook-zoom')).toHaveTextContent('800%');
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  });

  it('presses only the view chosen last when Fit and 100 % are one view (a photo no larger than the window)', () => {
    render(<ZoomControl zoom={1} fitScale={1} onChange={vi.fn()} placement="header" />);
    const fit = screen.getByRole('button', { name: 'Fit to screen' });
    const actual = screen.getByRole('button', { name: /Zoom to 100%/ });
    expect([fit.getAttribute('aria-pressed'), actual.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    fireEvent.click(actual);
    expect([fit.getAttribute('aria-pressed'), actual.getAttribute('aria-pressed')]).toEqual(['false', 'true']);
    fireEvent.click(fit);
    expect([fit.getAttribute('aria-pressed'), actual.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
  });

  it('rotates', () => {
    const onRotate = vi.fn();
    render(<ZoomControl zoom={1} fitScale={FIT} onChange={vi.fn()} onRotate={onRotate} placement="pill" />);
    fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    expect(onRotate).toHaveBeenCalledTimes(1);
  });

  it('is one button between fit and 100 % on a phone', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ZoomControl zoom={1} fitScale={FIT} onChange={onChange} onRotate={vi.fn()} placement="header" compact />);
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Rotate' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom 24%. Show at 100%' }));
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(1 / FIT, 6));
    rerender(<ZoomControl zoom={1 / FIT} fitScale={FIT} onChange={onChange} placement="header" compact />);
    expect(screen.getByRole('status')).toHaveTextContent('Zoom 100%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom 100%. Fit to screen' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });
});
