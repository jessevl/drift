/**
 * @file TargetOverlay.test.tsx
 * @description The targeted adjustment on the photo: a press on a colour finds its band (the mixer shows it), a drag up raises that band's chosen value as transient changes and one commit, the label names band and value, and a grey spot says it has nothing to change.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Rgba8 } from './engine/cpuRender';
import { defaultRecipe, type Band, type Recipe } from './engine/recipe';
import type { PhotoSession } from './session';
import { TargetOverlay } from './TargetOverlay';

/** A 20 × 10 proxy: orange on the left half, grey on the right. */
function proxy(): Rgba8 {
  const w = 20;
  const h = 10;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(x < 10 ? [235, 130, 30, 255] : [128, 128, 128, 255], (y * w + x) * 4);
  return { w, h, data };
}

const session = { proxy: proxy(), space: 'srgb' } as unknown as PhotoSession;

function Harness({ onRecipe, onBand, onCommit }: { onRecipe: (r: Recipe, t?: boolean) => void; onBand: (b: Band) => void; onCommit: () => void }) {
  const [recipe, setRecipe] = useState(defaultRecipe());
  return (
    <TargetOverlay
      session={session}
      recipe={recipe}
      prop="s"
      onChange={(r, t) => {
        setRecipe(r);
        onRecipe(r, t);
      }}
      onCommit={onCommit}
      onBand={onBand}
    />
  );
}

function setup() {
  const onRecipe = vi.fn();
  const onBand = vi.fn();
  const onCommit = vi.fn();
  render(<Harness onRecipe={onRecipe} onBand={onBand} onCommit={onCommit} />);
  const box = screen.getByTestId('target-overlay');
  vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  return { onRecipe, onBand, onCommit, box };
}

afterEach(() => vi.restoreAllMocks());

describe('TargetOverlay', () => {
  it('raises the saturation of the colour under the pointer as one drag', () => {
    const { box, onRecipe, onBand, onCommit } = setup();
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 40, clientY: 50, pointerType: 'mouse', button: 0 });
    expect(onBand).toHaveBeenCalledWith('orange');
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 40, clientY: 10 });
    expect(screen.getByRole('status')).toHaveTextContent(/Orange · Saturation/);
    fireEvent.pointerUp(box, { pointerId: 1 });
    const r = onRecipe.mock.calls.at(-1)?.[0] as Recipe;
    expect(r.mixer.orange.s).toBeGreaterThan(10);
    expect(r.mixer.orange.h).toBe(0);
    expect(onRecipe.mock.calls.every((c) => c[1] === true)).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('says a grey spot has no colour to change', () => {
    const { box, onRecipe, onBand, onCommit } = setup();
    fireEvent.pointerDown(box, { pointerId: 1, clientX: 160, clientY: 50, pointerType: 'mouse', button: 0 });
    expect(screen.getByRole('status')).toHaveTextContent('No colour here to change');
    fireEvent.pointerMove(box, { pointerId: 1, clientX: 160, clientY: 10 });
    fireEvent.pointerUp(box, { pointerId: 1 });
    expect(onBand).not.toHaveBeenCalled();
    expect(onRecipe).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
