/**
 * @file utils.test.ts
 * @description Unit tests for sync engine utility functions
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/utils.test.ts
 */

import { describe, it, expect } from 'vitest';
import {
  isNotUniqueError,
  is404Error,
  isNetworkError,
  isConflictError,
  describeError,
  isPermanentError,
  parseServerTime,
  runExclusive,
  extractBlockIds,
  parseContent,
  parseBlocks,
  reconstructContent,
} from './utils';

describe('syncEngine utils', () => {
  describe('Error Detection', () => {
    describe('isNotUniqueError', () => {
      it('returns true for PocketBase unique constraint error', () => {
        const error = {
          data: {
            id: { code: 'validation_not_unique', message: 'Record already exists' },
          },
        };
        expect(isNotUniqueError(error)).toBe(true);
      });

      it('reads the shape of a real PocketBase response error, where the field errors are nested in the body', () => {
        const error = { status: 400, data: { status: 400, message: 'Failed to create record.', data: { id: { code: 'validation_not_unique', message: 'Value must be unique.' } } } };
        expect(isNotUniqueError(error)).toBe(true);
        expect(isNotUniqueError({ data: { data: { id: { code: 'validation_min_text_constraint' } } } })).toBe(false);
      });

      it('returns false for other errors', () => {
        expect(isNotUniqueError({ data: { id: { code: 'other' } } })).toBe(false);
        expect(isNotUniqueError({ message: 'error' })).toBe(false);
        expect(isNotUniqueError(null)).toBe(false);
        expect(isNotUniqueError(undefined)).toBe(false);
      });
    });

    describe('is404Error', () => {
      it('returns true for status 404', () => {
        expect(is404Error({ status: 404 })).toBe(true);
      });

      it('returns false for other status codes', () => {
        expect(is404Error({ status: 200 })).toBe(false);
        expect(is404Error({ status: 500 })).toBe(false);
        expect(is404Error({})).toBe(false);
        expect(is404Error(null)).toBe(false);
      });
    });

    describe('isNetworkError', () => {
      it('returns true for status 0', () => {
        expect(isNetworkError({ status: 0 })).toBe(true);
      });

      it('returns true for status 429 (rate limit)', () => {
        expect(isNetworkError({ status: 429 })).toBe(true);
      });

      it('returns true for fetch error messages', () => {
        expect(isNetworkError(new Error('Failed to fetch'))).toBe(true);
        expect(isNetworkError(new Error('Network error occurred'))).toBe(true);
      });

      it('returns false for other errors', () => {
        expect(isNetworkError({ status: 500 })).toBe(false);
        expect(isNetworkError(new Error('Validation failed'))).toBe(false);
        expect(isNetworkError(null)).toBe(false);
      });
    });
  });

  describe('Content Utilities', () => {
    describe('extractBlockIds', () => {
      it('extracts block IDs from page content', () => {
        const content = JSON.stringify({
          'block-1': { type: 'Paragraph' },
          'block-2': { type: 'Heading' },
          'block-3': { type: 'List' },
        });
        
        const ids = extractBlockIds(content);
        
        expect(ids).toContain('block-1');
        expect(ids).toContain('block-2');
        expect(ids).toContain('block-3');
        expect(ids.length).toBe(3);
      });

      it('returns empty array for null content', () => {
        expect(extractBlockIds(null)).toEqual([]);
      });

      it('returns empty array for invalid JSON', () => {
        expect(extractBlockIds('not json')).toEqual([]);
      });
    });

    describe('parseContent', () => {
      it('parses valid JSON string', () => {
        const content = JSON.stringify({ key: 'value' });
        const parsed = parseContent(content);
        expect(parsed).toEqual({ key: 'value' });
      });

      it('returns empty object for null', () => {
        expect(parseContent(null)).toEqual({});
      });

      it('returns empty object for undefined', () => {
        expect(parseContent(undefined)).toEqual({});
      });

      it('returns empty object for invalid JSON', () => {
        expect(parseContent('not json')).toEqual({});
      });

      it('returns object if already parsed', () => {
        const obj = { key: 'value' };
        expect(parseContent(obj as unknown as string)).toEqual(obj);
      });
    });

    describe('parseBlocks', () => {
      it('parses page content directly', () => {
        const content = JSON.stringify({
          'block-1': { type: 'Paragraph' },
        });
        
        const blocks = parseBlocks(content);
        
        expect(blocks['block-1']).toEqual({ type: 'Paragraph' });
      });

      it('returns empty object for null content', () => {
        expect(parseBlocks(null)).toEqual({});
      });
    });

    describe('reconstructContent', () => {
      it('returns blocks directly for the block map format', () => {
        const blocks = { 'block-1': { type: 'Paragraph' } };
        
        const result = reconstructContent(blocks);
        
        expect(result).toEqual(blocks);
      });
    });
  });

  describe('Errors added for the item model', () => {
    it('isConflictError is true for status 409 only', () => {
      expect(isConflictError({ status: 409 })).toBe(true);
      expect(isConflictError({ status: 400 })).toBe(false);
      expect(isConflictError(null)).toBe(false);
    });

    it('isPermanentError is true for rejections retrying cannot fix', () => {
      expect(isPermanentError({ status: 400 })).toBe(true);
      expect(isPermanentError({ status: 403 })).toBe(true);
      expect(isPermanentError({ status: 409 })).toBe(true);
      expect(isPermanentError({ status: 404 })).toBe(false); // handled by the operation (create instead)
      expect(isPermanentError({ status: 429 })).toBe(false); // rate limit: retry
      expect(isPermanentError({ status: 500 })).toBe(false);
      expect(isPermanentError({ status: 0 })).toBe(false);
      expect(isPermanentError(new Error('boom'))).toBe(false);
    });
  });

  describe('describeError', () => {
    it('reads the message of an Error, of a plain object, or the string itself', () => {
      expect(describeError(new Error('boom'))).toBe('boom');
      expect(describeError({ status: 500, message: 'server said no' })).toBe('server said no');
      expect(describeError('plain')).toBe('plain');
      expect(describeError(null)).toBe('null');
    });
  });

  describe('parseServerTime', () => {
    it('reads the space-separated PocketBase format', () => {
      expect(parseServerTime('2026-10-09 10:00:00.000Z')).toBe(Date.UTC(2026, 9, 9, 10, 0, 0));
    });

    it('reads ISO strings and gives 0 for nothing or garbage', () => {
      expect(parseServerTime('2026-10-09T10:00:00.000Z')).toBe(Date.UTC(2026, 9, 9, 10, 0, 0));
      expect(parseServerTime('')).toBe(0);
      expect(parseServerTime(undefined)).toBe(0);
      expect(parseServerTime('not a time')).toBe(0);
    });
  });

  describe('runExclusive', () => {
    it('runs calls one after the other, in order, even when an earlier one fails', async () => {
      const log: string[] = [];
      const slow = runExclusive(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        log.push('slow');
      });
      const failing = runExclusive(async () => {
        log.push('failing');
        throw new Error('nope');
      });
      const fast = runExclusive(async () => {
        log.push('fast');
        return 42;
      });
      await slow;
      await expect(failing).rejects.toThrow('nope');
      expect(await fast).toBe(42);
      expect(log).toEqual(['slow', 'failing', 'fast']);
    });
  });
});
