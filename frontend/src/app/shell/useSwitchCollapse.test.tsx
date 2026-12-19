/**
 * @file useSwitchCollapse.test.tsx
 * @description Tests the Files | Photos switch's scroll-away: the progress math, which scrollers count (the stage's own, not a horizontal strip), the `--switch-p` written to the stage, and the clean-up.
 */
import { render } from '@testing-library/react';
import { useRef, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { SWITCH_PX, switchProgress, useSwitchCollapse } from './useSwitchCollapse';

function Probe({ enabled = true }: { enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useSwitchCollapse(ref, enabled, '/drive/photos');
  return <div ref={ref} />;
}

function stageWith(probe: ReactElement) {
  const view = render(
    <main data-testid="stage">
      {probe}
      <div data-stage-scroll data-testid="list" />
      <div data-testid="strip-parent">
        <div data-testid="strip" />
      </div>
    </main>,
  );
  const stage = view.getByTestId('stage');
  const scroll = (id: string, top: number) => {
    const el = view.getByTestId(id);
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
  };
  return { ...view, stage, scroll };
}

describe('useSwitchCollapse', () => {
  it('goes from 0 to 1 over the switch height', () => {
    expect(switchProgress(0)).toBe(0);
    expect(switchProgress(SWITCH_PX / 2)).toBe(0.5);
    expect(switchProgress(SWITCH_PX * 3)).toBe(1);
    expect(switchProgress(-20)).toBe(0);
  });

  it("writes the stage scroller's progress as --switch-p, ignores other scrollers and cleans up", () => {
    const { stage, scroll, unmount } = stageWith(<Probe />);
    expect(stage.style.getPropertyValue('--switch-p')).toBe('0');
    scroll('list', SWITCH_PX / 2);
    expect(stage.style.getPropertyValue('--switch-p')).toBe('0.5');
    scroll('strip', 0);
    expect(stage.style.getPropertyValue('--switch-p')).toBe('0.5');
    scroll('list', 400);
    expect(stage.style.getPropertyValue('--switch-p')).toBe('1');
    unmount();
    expect(stage.style.getPropertyValue('--switch-p')).toBe('');
  });

  it('writes nothing where the switch does not show', () => {
    const { stage } = stageWith(<Probe enabled={false} />);
    expect(stage.style.getPropertyValue('--switch-p')).toBe('');
  });
});
