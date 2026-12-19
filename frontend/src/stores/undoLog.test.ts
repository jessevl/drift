/**
 * @file undoLog.test.ts
 * @description The undo history on the device: a base's steps come back after a reload, are bounded per base, the oldest bases are forgotten first, and sign-out drops a workspace's history.
 */
import { describe, expect, it } from 'vitest';
import { clearUndoLog, readUndoLog, UNDO_BASES, UNDO_KEPT, writeUndoLog } from './undoLog';

describe('undoLog', () => {
  it('keeps the newest steps of a base and drops a workspace on sign-out', async () => {
    const steps = Array.from({ length: UNDO_KEPT + 5 }, (_, i) => ({ label: `step ${i}` }));
    await writeUndoLog('base1', 'ws1', steps, []);
    const kept = await readUndoLog<{ label: string }>('base1');
    expect(kept?.undos).toHaveLength(UNDO_KEPT);
    expect(kept?.undos[0]?.label).toBe('step 5');
    await clearUndoLog('ws1');
    expect(await readUndoLog('base1')).toBeNull();
  });

  it('forgets the bases used longest ago', async () => {
    for (let i = 0; i <= UNDO_BASES; i++) await writeUndoLog(`b${i}`, 'ws2', [{ label: 'x' }], []);
    expect(await readUndoLog('b0')).toBeNull();
    expect(await readUndoLog(`b${UNDO_BASES}`)).not.toBeNull();
  });
});
