/**
 * @file photoPictures.test.ts
 * @description Tests that a search by picture is asked once per workspace and text for a minute (Photos, the palette's All list and its Photos scope share it) and that a failure is not kept.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const searchByMeaning = vi.fn();
vi.mock('@/api/compassApi', () => ({ searchByMeaning: (...args: unknown[]) => searchByMeaning(...args) }));

const { findPictures } = await import('./photoPictures');

beforeEach(() => searchByMeaning.mockReset());

describe('findPictures', () => {
  it('asks Compass once per text for a minute, whatever the case or spaces', async () => {
    searchByMeaning.mockResolvedValue([{ id: 'p1' }]);
    await expect(findPictures('w', 'a dog', 1000)).resolves.toEqual([{ id: 'p1' }]);
    await findPictures('w', ' A dog ', 2000);
    expect(searchByMeaning).toHaveBeenCalledTimes(1);
    expect(searchByMeaning).toHaveBeenCalledWith('w', 'a dog', 'pictures', 200);
    await findPictures('w', 'a dog', 1000 + 61_000);
    expect(searchByMeaning).toHaveBeenCalledTimes(2);
  });

  it('answers no photos on a failure, and asks again next time', async () => {
    searchByMeaning.mockRejectedValueOnce(new Error('down')).mockResolvedValue([{ id: 'p2' }]);
    await expect(findPictures('w', 'cake', 5000)).resolves.toEqual([]);
    await expect(findPictures('w', 'cake', 5001)).resolves.toEqual([{ id: 'p2' }]);
  });
});
