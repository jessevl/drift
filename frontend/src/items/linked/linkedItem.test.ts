/**
 * @file linkedItem.test.ts
 * @description Tests the stand-in item of a linked file: the id round-trips the workspace, the folder name and the path (colons, slashes and spaces included), and real item ids are not mistaken for it.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { linkedFileItem, linkedItemId, parseLinkedId } from './linkedItem';

describe('linked item ids', () => {
  it('round-trips a path with colons, slashes and spaces', () => {
    const ref = { workspace: 'w1', name: 'media stack', path: 'Movies/Live: 2026/a b.mkv' };
    expect(parseLinkedId(linkedItemId(ref))).toEqual(ref);
  });

  it('keeps a folder name that holds a colon apart from the path', () => {
    const ref = { workspace: 'w1', name: 'a:b', path: 'x:y.txt' };
    expect(parseLinkedId(linkedItemId(ref))).toEqual(ref);
  });

  it('does not read the id of a real item', () => {
    expect(parseLinkedId('abc123def456ghi')).toBeNull();
    expect(parseLinkedId('linked:broken')).toBeNull();
  });

  it('builds a file item from an entry', () => {
    const item = linkedFileItem({ workspace: 'w1', name: 'media' }, { name: 'a.png', path: 'pics/a.png', type: 'file', size: 12, modified: '2026-11-01T10:00:00Z', mime: 'image/png' });
    expect(item).toMatchObject({ type: 'file', name: 'a.png', mime: 'image/png', size: 12, workspace: 'w1' });
    expect(parseLinkedId(item.id)).toEqual({ workspace: 'w1', name: 'media', path: 'pics/a.png' });
  });
});
