/**
 * @file compassText.test.ts
 * @description The background status says how far it is, when the rest is read, and when everything is done; features without background work keep their line.
 */
import { describe, expect, it } from 'vitest';
import { FEATURE_TEXT, computeWords, failedWords, functionWords, msWords, progressLine } from './compassText';

const night = { start: 1, end: 6 };

describe('progressLine', () => {
  it('says how far, and when the rest comes', () => {
    expect(progressLine('pictures', { done: 212, total: 230 }, night)).toBe('212 of 230 photos read · the rest from 01:30 tonight, or Catch up now');
  });
  it('says when all is read, or nothing is there', () => {
    expect(progressLine('meaning', { done: 54, total: 54 }, night)).toBe('All 54 pages, files and folders read');
    expect(progressLine('meaning', { done: 0, total: 0 }, night)).toBe('Nothing to read yet');
  });
  it('keeps the line of a feature without background work', () => {
    expect(progressLine('rewrite', { done: 0, total: 0 }, night)).toBe(FEATURE_TEXT.rewrite.line);
  });
  it('names every feature with AI or what it finds', () => {
    for (const { name } of Object.values(FEATURE_TEXT)) expect(name).toMatch(/AI|photos|meaning|faces/);
  });
});

describe('usage words', () => {
  it('names the functions, and keeps an unknown one', () => {
    expect(functionWords('embed/image')).toBe('Photos by what is in them');
    expect(functionWords('text/new')).toBe('text/new');
  });
  it('says compute, latency and failures in words', () => {
    expect(computeWords(40.4)).toBe('40 s');
    expect(computeWords(720)).toBe('12 min');
    expect(computeWords(9000)).toBe('2.5 h');
    expect(msWords(900)).toBe('900 ms');
    expect(msWords(4100)).toBe('4.1 s');
    expect(failedWords({ errors: 1, rejected: 2 })).toBe('3 failed');
    expect(failedWords({})).toBe('none failed');
  });
});
