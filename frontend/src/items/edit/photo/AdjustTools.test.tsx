/**
 * @file AdjustTools.test.tsx
 * @description The adjustment tools as people use them: Light puts exposure on a dial and keeps the other tones as sliders, and on a phone shows one control at a time; Color's profile is a segmented control, the white balance presets set both sliders and show which one is on, the mixer's band chips choose the band and the targeted adjustment switches on with its choice of what a drag changes, the grading wheels choose a range and move its puck; on a phone Color splits into Adjust, Mixer and Grading.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ColorTool, LightTool } from './AdjustTools';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { TARGET_OFF, type TargetState } from './tactile/targetMath';

function Color({ phone = false, onRecipe }: { phone?: boolean; onRecipe?: (r: Recipe) => void }) {
  const [recipe, setRecipe] = useState(defaultRecipe());
  const [target, setTarget] = useState<TargetState>(TARGET_OFF);
  const change = (r: Recipe) => {
    setRecipe(r);
    onRecipe?.(r);
  };
  return <ColorTool recipe={recipe} onChange={change} onCommit={() => undefined} phone={phone} onAutoWhiteBalance={() => undefined} picking={false} onPick={() => undefined} target={target} onTarget={setTarget} />;
}

describe('LightTool', () => {
  it('puts exposure on a dial and the other tones on sliders', () => {
    render(<LightTool recipe={defaultRecipe()} onChange={() => undefined} onCommit={() => undefined} onAuto={() => undefined} />);
    expect(screen.getByRole('slider', { name: 'Exposure' }).tagName).toBe('DIV');
    expect(screen.getByRole('slider', { name: 'Contrast' })).toHaveAttribute('type', 'range');
  });

  it('shows one control at a time on a phone', () => {
    const onChange = vi.fn();
    render(<LightTool recipe={defaultRecipe()} onChange={onChange} onCommit={() => undefined} onAuto={() => undefined} phone />);
    const row = screen.getByRole('group', { name: 'Light adjustments' });
    expect(within(row).getByRole('button', { name: 'Exposure, 0.00' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('slider')).toHaveLength(1);
    fireEvent.click(within(row).getByRole('button', { name: 'Shadows, 0' }));
    const dial = screen.getByRole('slider', { name: 'Shadows' });
    fireEvent.keyDown(dial, { key: 'ArrowRight', shiftKey: true });
    expect((onChange.mock.calls[0]?.[0] as Recipe).light.shadows).toBe(10);
    expect(within(row).getByRole('button', { name: 'Auto light' })).toBeInTheDocument();
  });
});

describe('ColorTool', () => {
  it('chooses the profile on a segmented control', () => {
    const onRecipe = vi.fn();
    render(<Color onRecipe={onRecipe} />);
    fireEvent.click(screen.getByRole('radio', { name: 'B&W' }));
    expect(onRecipe).toHaveBeenLastCalledWith(expect.objectContaining({ profile: 'mono' }));
    expect(screen.getByRole('region', { name: 'B&W mixer' })).toBeInTheDocument();
  });

  it('offers As shot, Auto and the eyedropper, and no named lights', () => {
    const onRecipe = vi.fn();
    render(<Color onRecipe={onRecipe} />);
    const asShot = screen.getByRole('button', { name: 'As shot' });
    expect(asShot).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pick neutral' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Daylight|Tungsten|Cloudy/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Temperature' }), { key: 'PageDown' });
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).color.temp).toBe(-20);
    fireEvent.click(asShot);
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).color).toMatchObject({ temp: 0, tint: 0 });
    expect(asShot).toBeDisabled();
  });

  it('chooses a mixer band with its chip and switches the targeted adjustment on', () => {
    const onRecipe = vi.fn();
    render(<Color onRecipe={onRecipe} />);
    const bands = screen.getByRole('group', { name: 'Colour band' });
    expect(within(bands).getAllByRole('button')).toHaveLength(8);
    fireEvent.click(within(bands).getByRole('button', { name: 'Blue' }));
    expect(within(bands).getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(screen.getByLabelText('Saturation', { selector: '#mixer-blue-s' }), { key: 'ArrowUp' });
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).mixer.blue.s).toBe(1);
    expect(within(bands).getByRole('button', { name: 'Blue, edited' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Drag on photo' }));
    expect(screen.getByRole('button', { name: 'Drag on photo' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/drag up or down to change it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Luminance' }));
    expect(screen.getByRole('radio', { name: 'Luminance' })).toHaveAttribute('aria-checked', 'true');
  });

  it('grades a range with its wheel', () => {
    const onRecipe = vi.fn();
    render(<Color onRecipe={onRecipe} />);
    const ranges = screen.getByRole('group', { name: 'Tonal range' });
    fireEvent.click(within(ranges).getByRole('button', { name: 'Midtones' }));
    const puck = screen.getByRole('slider', { name: 'Midtones colour' });
    fireEvent.keyDown(puck, { key: 'ArrowUp', shiftKey: true });
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).grading.midtones.c).toBe(10);
    expect(within(ranges).getByRole('button', { name: 'Midtones, graded' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Midtones hue: 0°/ }));
    const field = screen.getByRole('textbox', { name: 'Midtones hue value' });
    fireEvent.change(field, { target: { value: '400' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).grading.midtones.h).toBe(40);
  });

  it('splits into Adjust, Mixer and Grading on a phone', () => {
    render(<Color phone />);
    expect(screen.getByRole('group', { name: 'Color adjustments' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pick a neutral spot' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'White balance as shot' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Profile' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Mixer' }));
    const orange = screen.getByRole('group', { name: 'Orange adjustments' });
    fireEvent.click(within(orange).getByRole('button', { name: 'Drag on photo' }));
    expect(within(orange).getByRole('button', { name: 'Drag on photo' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'Grading' }));
    expect(screen.getByRole('slider', { name: 'Shadows colour' })).toBeInTheDocument();
  });
});
