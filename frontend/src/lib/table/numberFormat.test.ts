/**
 * @file numberFormat.test.ts
 * @description Unit tests for reading how a column of numbers was written
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/utils/numberFormat.test.ts
 */

import { describe, it, expect } from 'vitest';
import { detectNumberFormat } from './numberFormat';
import { analyzeNumber } from './parseValues';

describe('analyzeNumber', () => {
  it('reports currency, decimals and grouping as written', () => {
    expect(analyzeNumber('€53,166.00')).toEqual({ value: 53166, currency: 'EUR', percent: false, fractionDigits: 2, grouped: true });
    expect(analyzeNumber('12.50 USD')).toMatchObject({ value: 12.5, currency: 'USD', fractionDigits: 2, grouped: false });
  });

  it('reads percentages as fractions', () => {
    expect(analyzeNumber('12.5%')).toMatchObject({ value: 0.125, percent: true, fractionDigits: 1 });
    expect(analyzeNumber('-3%')?.value).toBe(-0.03);
  });
});

describe('detectNumberFormat', () => {
  it('detects a shared currency and its decimals', () => {
    expect(detectNumberFormat(['€65,000.00', '€27,000.00', ''])).toEqual({ style: 'currency', currency: 'EUR', decimals: 2 });
  });

  it('detects percentages', () => {
    expect(detectNumberFormat(['10%', '12.5%'])).toEqual({ style: 'percent', decimals: undefined });
  });

  it('detects grouped numbers', () => {
    expect(detectNumberFormat(['1,234', '56'])).toEqual({ style: 'number', decimals: undefined, grouping: true });
  });

  it('returns nothing for plain numbers or text', () => {
    expect(detectNumberFormat(['12', '7'])).toBeUndefined();
    expect(detectNumberFormat(['n/a', ''])).toBeUndefined();
  });
});
