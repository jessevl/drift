/**
 * @file convertTable.test.ts
 * @description Unit tests for the convert flow's parts that need no server: sending rows in chunks of 1,000 (a 5,000-row table is five requests, the last one final), the embed height that matches the table, the column "fit to text" width, and the ten-second paste chip.
 */
import { describe, expect, it } from 'vitest';
import { CONVERT_CHUNK_ROWS, embedHeightFor, sendRowsInChunks } from './convertTable';
import { PASTE_CHIP_MS, markPasted, pasteChipRemaining } from './pasteChip';
import { fitWidth } from './utils/fitWidth';
import { tableToBase } from '@/lib/table/tableToBase';
import type { TableElement } from './types';

describe('sendRowsInChunks', () => {
  it('sends 5,000 rows as five chunks of 1,000, the last one final', async () => {
    const table = {
      props: { headerRow: true },
      children: [
        { children: [{ children: [{ text: 'Name' }] }, { children: [{ text: 'Qty' }] }] },
        ...Array.from({ length: 5000 }, (_, i) => ({ children: [{ children: [{ text: `row ${i}` }] }, { children: [{ text: String(i) }] }] })),
      ],
    };
    const { rows } = tableToBase(table);
    expect(rows).toHaveLength(5000);

    const sent: { size: number; final: boolean }[] = [];
    const chunks = await sendRowsInChunks(rows, async (chunk, final) => {
      sent.push({ size: chunk.length, final });
    });
    expect(CONVERT_CHUNK_ROWS).toBe(1000);
    expect(chunks).toBe(5);
    expect(sent).toEqual([
      { size: 1000, final: false },
      { size: 1000, final: false },
      { size: 1000, final: false },
      { size: 1000, final: false },
      { size: 1000, final: true },
    ]);
  });

  it('marks a partial last chunk final and sends nothing for no rows', async () => {
    const finals: boolean[] = [];
    expect(await sendRowsInChunks(Array.from({ length: 1500 }, () => ({})), async (_, final) => void finals.push(final))).toBe(2);
    expect(finals).toEqual([false, true]);
    expect(await sendRowsInChunks([], async () => undefined)).toBe(0);
  });

  it('stops at the first failed chunk', async () => {
    let calls = 0;
    await expect(
      sendRowsInChunks(Array.from({ length: 3000 }, () => ({})), async () => {
        calls += 1;
        if (calls === 2) throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    expect(calls).toBe(2);
  });
});

describe('embedHeightFor', () => {
  it('follows the table within bounds', () => {
    expect(embedHeightFor(300)).toBe(300);
    expect(embedHeightFor(40)).toBe(200);
    expect(embedHeightFor(5000)).toBe(640);
    expect(embedHeightFor(0)).toBe(360);
  });
});

describe('fitWidth', () => {
  const table = (...texts: string[]) =>
    ({ children: texts.map((text) => ({ children: [{ children: [{ text }] }] })) }) as unknown as TableElement;

  it('fits the longest line of the column, within bounds', () => {
    expect(fitWidth(table('ab', 'a much longer line'), 0)).toBe(18 * 8 + 28);
    expect(fitWidth(table(''), 0)).toBe(80);
    expect(fitWidth(table('x'.repeat(500)), 0)).toBe(480);
    expect(fitWidth(table('one\nsecond line'), 0)).toBe(11 * 8 + 28);
    expect(fitWidth(null, 0)).toBe(80);
  });
});

describe('the paste chip', () => {
  it('shows for ten seconds after a paste and not for other tables', () => {
    markPasted('t1', 1_000);
    expect(pasteChipRemaining('t1', 1_000)).toBe(PASTE_CHIP_MS);
    expect(pasteChipRemaining('t1', 1_000 + PASTE_CHIP_MS - 1)).toBe(1);
    expect(pasteChipRemaining('t1', 1_000 + PASTE_CHIP_MS)).toBe(0);
    expect(pasteChipRemaining('other', 1_000)).toBe(0);
  });
});
