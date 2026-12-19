/**
 * @file tracks.test.ts
 * @description The preview tracks: each control that changes a colour or a tone gets the gradient of what it does, by its id (a mask's temperature reads like the global one), and amounts keep a plain track.
 */
import { describe, expect, it } from 'vitest';
import { hueTrack, TEMP_TRACK, TINT_TRACK, trackFor } from './tracks';

describe('trackFor', () => {
  it('gives white balance its blue to yellow and green to magenta, for the global and a mask alike', () => {
    expect(trackFor('color-temp')).toBe(TEMP_TRACK);
    expect(trackFor('mask-0-temp')).toBe(TEMP_TRACK);
    expect(trackFor('color-tint')).toBe(TINT_TRACK);
  });

  it('draws a band hue slider between its neighbours (orange at 55°)', () => {
    expect(trackFor('mixer-orange-h')).toBe(hueTrack(55));
    expect(trackFor('mixer-orange-h')).toContain('oklch(0.7 0.15 25)');
    expect(trackFor('mixer-orange-h')).toContain('oklch(0.7 0.15 85)');
  });

  it('starts saturation from grey and tone sliders from dark', () => {
    expect(trackFor('color-saturation')).toMatch(/^linear-gradient\(to right, oklch\(0\.68 0 0\)/);
    expect(trackFor('light-shadows')).toMatch(/oklch\(0\.18 0 0\)/);
    expect(trackFor('bw-blue')).toContain(' 255)');
  });

  it('keeps amounts and detail plain', () => {
    expect(trackFor('effects-clarity')).toBeUndefined();
    expect(trackFor('effects-grain')).toBeUndefined();
    expect(trackFor('brush-size')).toBeUndefined();
  });
});
