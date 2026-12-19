/**
 * @file taskUrl.test.ts
 * @description The decisions that tie the open task to `?task=`.
 */
import { describe, expect, it } from 'vitest';
import { planTaskUrl, taskParamOf } from './taskUrl';

describe('planTaskUrl', () => {
  it('does nothing while URL and panel agree', () => {
    expect(planTaskUrl(undefined, undefined, undefined, undefined)).toBe('none');
    expect(planTaskUrl('a', 'a', 'a', 'a')).toBe('none');
  });
  it('opens a task from the URL on a reload or a link', () => {
    expect(planTaskUrl('a', undefined, undefined, undefined)).toBe('applyUrl');
  });
  it('closes the task when Back removes it from the URL', () => {
    expect(planTaskUrl(undefined, 'a', 'a', 'a')).toBe('applyUrl');
  });
  it('adds one history entry when a task is opened from nothing', () => {
    expect(planTaskUrl(undefined, 'a', undefined, undefined)).toBe('push');
  });
  it('replaces the entry when another task is opened', () => {
    expect(planTaskUrl('a', 'b', 'a', 'a')).toBe('replace');
  });
  it('closes by going back when the panel is closed', () => {
    expect(planTaskUrl('a', undefined, 'a', 'a')).toBe('close');
  });
});

describe('taskParamOf', () => {
  it('keeps an id and drops anything else', () => {
    expect(taskParamOf({ task: 'abc123' })).toBe('abc123');
    expect(taskParamOf({ task: '../x' })).toBeUndefined();
    expect(taskParamOf({ task: 5 })).toBeUndefined();
    expect(taskParamOf(null)).toBeUndefined();
  });
});
