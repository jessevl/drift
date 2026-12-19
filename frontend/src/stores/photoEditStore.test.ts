/**
 * @file photoEditStore.test.ts
 * @description The photo edit store: copying keeps a clean recipe, presets drop the framing, spots and masks, are saved to the person's preferences on the server, are read back from there, and presets an older version kept in the browser move to the server once.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRecipe } from '@/items/edit/photo/engine/recipe';

const prefs = vi.hoisted(() => ({ saved: null as unknown, save: vi.fn() }));
vi.mock('@/api/userPrefsApi', () => ({
  fetchUserPref: () => Promise.resolve(prefs.saved),
  saveUserPref: (key: string, value: unknown) => {
    prefs.save(key, value);
    prefs.saved = value;
    return Promise.resolve();
  },
}));
const { usePhotoEditStore, MAX_PRESETS } = await import('./photoEditStore');

describe('photoEditStore', () => {
  beforeEach(() => {
    usePhotoEditStore.setState({ copied: null, presets: [], loaded: false });
    prefs.saved = null;
    prefs.save.mockReset();
    localStorage.clear();
    vi.useRealTimers();
  });

  it('copies a recipe', () => {
    const r = defaultRecipe();
    r.light.exposure = 1;
    usePhotoEditStore.getState().copy(r);
    expect(usePhotoEditStore.getState().copied?.light.exposure).toBe(1);
  });

  it('keeps presets without their crop and saves them to the server', () => {
    vi.useFakeTimers();
    const r = defaultRecipe();
    r.color.temp = 12;
    r.geometry.angle = 4;
    usePhotoEditStore.getState().addPreset('  Warm  ', r);
    const [p] = usePhotoEditStore.getState().presets;
    expect(p?.name).toBe('Warm');
    expect(p?.recipe.color.temp).toBe(12);
    expect(p?.recipe.geometry.angle).toBe(0);
    vi.advanceTimersByTime(500);
    expect(prefs.save).toHaveBeenCalledWith('photoPresets', [p]);
    usePhotoEditStore.getState().removePreset(p?.id ?? '');
    expect(usePhotoEditStore.getState().presets).toEqual([]);
  });

  it('reads the presets from the server and moves the ones this browser kept', async () => {
    prefs.saved = [{ id: 'a', name: 'Server', recipe: { v: 2, light: { exposure: 0.5 } } }];
    localStorage.setItem('drift-photo-edit', JSON.stringify({ state: { presets: [{ id: 'b', name: 'Local', recipe: { v: 2 } }] } }));
    await usePhotoEditStore.getState().load();
    expect(usePhotoEditStore.getState().presets.map((p) => p.name)).toEqual(['Server', 'Local']);
    expect(usePhotoEditStore.getState().presets[0]?.recipe.light.exposure).toBe(0.5);
    expect(prefs.save).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('drift-photo-edit')).toBeNull();
  });

  it('stops adding at the limit', () => {
    usePhotoEditStore.setState({ presets: Array.from({ length: MAX_PRESETS }, (_, i) => ({ id: String(i), name: String(i), recipe: defaultRecipe() })) });
    expect(usePhotoEditStore.getState().addPreset('One more', defaultRecipe())).toBe(false);
  });
});
