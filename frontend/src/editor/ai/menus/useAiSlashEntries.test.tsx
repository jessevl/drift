/**
 * @file useAiSlashEntries.test.tsx
 * @description The "/" menu's "Write with AI…" entry shows only when Compass offers one of the page actions and the person shows AI text.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AiFeature } from '@/api/compassApi';
import type { AiPageHost } from '../aiHost';
import { useCompassStore } from '@/stores/compassStore';
import { useAiSlashEntries } from './useAiSlashEntries';

const host: AiPageHost = { root: () => null, readOnly: () => false, target: () => null, stillAsAsked: () => true, applyRewrite: () => true, insertSummary: () => true, endSelection: () => undefined, aboveTarget: () => null, insertBlocks: () => true };
const entries = (features: AiFeature[], hideAi = false) => {
  useCompassStore.setState({ features, hideAi });
  return renderHook(() => useAiSlashEntries(host)).result.current;
};

describe('useAiSlashEntries', () => {
  it('offers Write with AI when Compass offers a page action', () => {
    for (const feature of ['rewrite', 'keypoints', 'continue'] as const) {
      const { options, actions } = entries([feature]);
      expect(options.map((o) => o.title)).toEqual(['Write with AI…']);
      expect(Object.keys(actions)).toEqual(['AiWrite']);
    }
  });

  it('shows nothing without Compass, with only actions that need chosen blocks, with AI text hidden, or in an editor that cannot write on the line', () => {
    expect(entries([]).options).toEqual([]);
    expect(entries(['translate', 'reshape']).options).toEqual([]);
    expect(entries(['rewrite', 'keypoints', 'continue'], true).options).toEqual([]);
    useCompassStore.setState({ features: ['rewrite'], hideAi: false });
    const rewritesOnly: AiPageHost = { ...host, aboveTarget: undefined, insertBlocks: undefined };
    expect(renderHook(() => useAiSlashEntries(rewritesOnly)).result.current.options).toEqual([]);
  });
});
