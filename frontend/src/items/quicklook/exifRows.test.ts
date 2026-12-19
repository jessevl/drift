/**
 * @file exifRows.test.ts
 * @description Tests the camera fact rows of the info drawer: full facts, partial facts, and metadata that has none or the wrong shape.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { exifRows } from './exifRows';

describe('exifRows', () => {
  it('lists camera, lens, exposure and focal length', () => {
    const meta = { width: 100, exif: { camera: 'Canon EOS R5', lens: 'RF 24-70', iso: 400, aperture: 2.8, shutter: '1/250', focalLength: 50 } };
    expect(exifRows(meta)).toEqual([
      { label: 'Camera', value: 'Canon EOS R5' },
      { label: 'Lens', value: 'RF 24-70' },
      { label: 'Exposure', value: 'ISO 400 · ƒ/2.8 · 1/250 s' },
      { label: 'Focal length', value: '50 mm' },
    ]);
  });

  it('leaves out what is missing', () => {
    expect(exifRows({ exif: { iso: 100 } })).toEqual([{ label: 'Exposure', value: 'ISO 100' }]);
    expect(exifRows({ exif: { camera: '  ', aperture: -1, focalLength: 'wide' } })).toEqual([]);
  });

  it('ignores metadata without facts', () => {
    expect(exifRows(null)).toEqual([]);
    expect(exifRows('{}')).toEqual([]);
    expect(exifRows({ exif: 'x' })).toEqual([]);
    expect(exifRows({ duration: 3 })).toEqual([]);
  });
});
